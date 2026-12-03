import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db/prisma';
import { writeAuditLog } from '@/lib/security/audit';
import { requirePermission } from '@/lib/security/auth';
import { decryptSecret, encryptSecret } from '@/lib/security/encryption';
import { getClientIp } from '@/lib/security/rateLimit';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';
import { rotateAllStoredSecrets } from '@/lib/security/secretVault';
import {
  generateRecoveryCodes,
  generateTotpEnrollment,
  verifyTotpCode,
} from '@/lib/security/totp';

const SecurityActionSchema = z.object({
  action: z.enum([
    'ENROLL_TOTP_MFA',
    'CONFIRM_TOTP_MFA',
    'DISABLE_TOTP_MFA',
    'ROTATE_VAULT_SECRETS',
    'REVOKE_ALL_NON_CURRENT_SESSIONS',
  ]),
  totpSecretBase32: z.string().max(128).optional(),
  totpCode: z.string().max(32).optional(),
});

export async function GET(req: NextRequest) {
  const auth = await requirePermission(req, 'MANAGE_SECURITY_SETTINGS');
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const actor = auth.actor.user;

  const [activeSessions, recentLogins, secretCount] = await Promise.all([
    prisma.session.findMany({
      where: {
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      include: {
        user: {
          select: { id: true, fullName: true, email: true, role: true },
        },
      },
      orderBy: { lastAuthenticatedAt: 'desc' },
      take: 25,
    }),
    prisma.loginHistory.findMany({
      orderBy: { createdAt: 'desc' },
      take: 25,
    }),
    prisma.providerSecret.count(),
  ]);

  return NextResponse.json(
    {
      securityPosture: {
        passwordHashingAlgorithm: 'Argon2id (RFC 9106, 4 MiB, t=2, p=1)',
        secretVaultCipher: 'AES-256-GCM (96-bit random IV + 128-bit auth tag)',
        csrfProtection: 'Same-Origin Header & Origin Verification Enabled',
        sessionStorage: 'PostgreSQL Session Table + HttpOnly Cookie',
        currentAdminMfaEnabled: actor.mfaEnabled,
        encryptedProviderKeysCount: secretCount,
        brokerAutoExecutionStatus: 'PERMANENTLY DISABLED (Safety Guard Active)',
      },
      activeSessions: activeSessions.map((s) => ({
        id: s.id,
        userId: s.userId,
        userEmail: s.user.email,
        userFullName: s.user.fullName,
        userRole: s.user.role,
        ipAddress: s.ipAddress,
        userAgent: s.userAgent,
        createdAt: s.createdAt.toISOString(),
        lastSeenAt: s.lastAuthenticatedAt.toISOString(),
        expiresAt: s.expiresAt.toISOString(),
        isCurrentSession: s.id === auth.actor.session.id,
      })),
      recentLogins: recentLogins.map((l) => ({
        id: l.id,
        emailAttempted: l.emailAttempted,
        success: l.success,
        failureReason: l.failureReason,
        ipAddress: l.ipAddress,
        userAgent: l.userAgent,
        createdAt: l.createdAt.toISOString(),
      })),
    },
    { status: 200 }
  );
}

export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) {
    return NextResponse.json({ error: 'CSRF origin check failed.' }, { status: 403 });
  }

  const auth = await requirePermission(req, 'MANAGE_SECURITY_SETTINGS');
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const bodyResult = await parseSafeJsonBody(req, 16384);
  if (!bodyResult.ok) {
    return NextResponse.json({ error: bodyResult.error }, { status: bodyResult.status });
  }

  const parsed = SecurityActionSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid security action payload.', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const payload = parsed.data;
  const actor = auth.actor.user;
  const ip = getClientIp(req);

  if (actor.mfaEnabled && ['ENROLL_TOTP_MFA', 'CONFIRM_TOTP_MFA'].includes(payload.action)) {
    return NextResponse.json({ error: 'TOTP MFA is already enabled.' }, { status: 409 });
  }

  if (payload.action === 'ENROLL_TOTP_MFA') {
    const enrollment = generateTotpEnrollment(actor.email);
    await writeAuditLog({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'ADMIN_MFA_ENROLLMENT_INITIATED',
      targetType: 'USER',
      targetId: actor.id,
      ipAddress: ip,
    });
    return NextResponse.json({ enrollment }, { status: 200 });
  }

  if (payload.action === 'CONFIRM_TOTP_MFA') {
    if (!payload.totpSecretBase32 || !payload.totpCode) {
      return NextResponse.json(
        { error: 'Both totpSecretBase32 and totpCode are required to confirm MFA.' },
        { status: 400 }
      );
    }

    const isValid = verifyTotpCode(payload.totpSecretBase32, payload.totpCode);
    if (!isValid) {
      return NextResponse.json(
        { error: 'Invalid 6-digit TOTP verification code. Please check your authenticator app.' },
        { status: 400 }
      );
    }

    const encryptedTotp = encryptSecret(payload.totpSecretBase32, 1);
    const recovery = generateRecoveryCodes(8);

    const enrolled = await prisma.user.updateMany({
      where: { id: actor.id, mfaEnabled: false },
      data: {
        mfaEnabled: true,
        mfaSecretEncrypted: encryptedTotp.encryptedValue,
        mfaRecoveryCodesHash: JSON.stringify(recovery.hashedCodes),
      },
    });
    if (enrolled.count !== 1) {
      return NextResponse.json({ error: 'TOTP MFA is already enabled.' }, { status: 409 });
    }

    await writeAuditLog({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'ADMIN_MFA_ENABLED',
      targetType: 'USER',
      targetId: actor.id,
      ipAddress: ip,
    });

    return NextResponse.json(
      {
        mfaEnabled: true,
        recoveryCodes: recovery.plainCodes,
        message:
          'TOTP Multi-Factor Authentication is now active. Store your one-time recovery codes safely.',
      },
      { status: 200 }
    );
  }

  if (payload.action === 'DISABLE_TOTP_MFA') {
    if (actor.mfaEnabled) {
      if (!actor.mfaSecretEncrypted || !payload.totpCode) {
        return NextResponse.json({ error: 'A current TOTP verification code is required.' }, { status: 400 });
      }
      const secret = decryptSecret(actor.mfaSecretEncrypted);
      if (!verifyTotpCode(secret, payload.totpCode)) {
        return NextResponse.json({ error: 'Invalid TOTP verification code.' }, { status: 400 });
      }
    }

    await prisma.user.update({
      where: { id: actor.id },
      data: {
        mfaEnabled: false,
        mfaSecretEncrypted: null,
        mfaRecoveryCodesHash: null,
      },
    });

    await writeAuditLog({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'ADMIN_MFA_DISABLED',
      targetType: 'USER',
      targetId: actor.id,
      ipAddress: ip,
    });

    return NextResponse.json(
      { mfaEnabled: false, message: 'TOTP MFA has been disabled for your account.' },
      { status: 200 }
    );
  }

  if (payload.action === 'ROTATE_VAULT_SECRETS') {
    const result = await rotateAllStoredSecrets();

    await writeAuditLog({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'VAULT_ENCRYPTION_KEYS_ROTATED',
      targetType: 'PROVIDER_SECRET',
      ipAddress: ip,
      metadata: { rotatedCount: result.rotatedCount },
    });

    return NextResponse.json(
      {
        rotatedCount: result.rotatedCount,
        message: `Re-encrypted ${result.rotatedCount} stored API secret(s) with fresh AES-256-GCM nonces and incremented encryption versions.`,
      },
      { status: 200 }
    );
  }

  // REVOKE_ALL_NON_CURRENT_SESSIONS
  const revoked = await prisma.session.updateMany({
    where: {
      id: { not: auth.actor.session.id },
      revokedAt: null,
    },
    data: {
      revokedAt: new Date(),
    },
  });

  await writeAuditLog({
    actorId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'GLOBAL_SESSIONS_REVOKED',
    targetType: 'SESSION',
    ipAddress: ip,
    metadata: { revokedCount: revoked.count },
  });

  return NextResponse.json(
    {
      revokedCount: revoked.count,
      message: `Revoked ${revoked.count} other active session(s) across the platform.`,
    },
    { status: 200 }
  );
}
