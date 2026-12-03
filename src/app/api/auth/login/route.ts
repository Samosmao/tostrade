import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { ensureDefaultDatabaseRecords, prisma, toSafeUser } from '@/lib/db/prisma';
import { writeAuditLog } from '@/lib/security/audit';
import {
  SESSION_COOKIE_NAME,
  SESSION_DURATION_SECONDS,
  createDatabaseSession,
} from '@/lib/security/auth';
import { decryptSecret } from '@/lib/security/encryption';
import { verifyPassword } from '@/lib/security/password';
import { checkRateLimit, getClientIp } from '@/lib/security/rateLimit';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';
import { verifyAndConsumeRecoveryCode, verifyTotpCode } from '@/lib/security/totp';

const LoginRequestSchema = z
  .object({
    email: z.string().max(160).optional(),
    username: z.string().max(160).optional(),
    password: z.string().min(1).max(128),
    totpCode: z.string().max(32).optional(),
    remember: z.boolean().optional(),
  })
  .refine((data) => Boolean(data.email?.trim() || data.username?.trim()), {
    message: 'Email or username is required.',
  });

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;

export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) {
    return NextResponse.json({ error: 'CSRF origin check failed.' }, { status: 403 });
  }

  const ip = getClientIp(req);
  const rl = checkRateLimit(ip, 'AUTH_LOGIN');
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many login attempts. Please wait before retrying.' },
      {
        status: 429,
        headers: { 'Retry-After': String(rl.retryAfterSeconds) },
      }
    );
  }

  const bodyResult = await parseSafeJsonBody(req, 4096);
  if (!bodyResult.ok) {
    return NextResponse.json({ error: bodyResult.error }, { status: bodyResult.status });
  }

  const parsed = LoginRequestSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid login payload. Email/username and password are required.' },
      { status: 400 }
    );
  }

  const identifier = (parsed.data.email ?? parsed.data.username ?? '').trim();
  const normalizedIdentifier = identifier.toLowerCase();
  const { password, totpCode } = parsed.data;
  const userAgent = req.headers.get('user-agent');

  await ensureDefaultDatabaseRecords();

  // Strictly authenticate against PostgreSQL User records only.
  // No default or hardcoded credentials exist. Initial Super Admin creation requires /api/auth/bootstrap.
  const user = await prisma.user.findFirst({
    where: {
      OR: [
        { email: { equals: normalizedIdentifier, mode: 'insensitive' } },
        { fullName: { equals: identifier, mode: 'insensitive' } },
      ],
    },
    orderBy: { createdAt: 'asc' },
  });

  if (!user) {
    await prisma.loginHistory.create({
      data: {
        emailAttempted: normalizedIdentifier,
        success: false,
        failureReason: 'USER_NOT_FOUND',
        ipAddress: ip,
        userAgent: userAgent?.slice(0, 255) ?? null,
      },
    });
    await writeAuditLog({
      actorEmail: normalizedIdentifier,
      action: 'USER_LOGIN_FAILED',
      targetType: 'AUTH',
      ipAddress: ip,
      metadata: { reason: 'USER_NOT_FOUND' },
    });
    return NextResponse.json({ error: 'Invalid credentials.' }, { status: 401 });
  }

  const now = new Date();

  // Check brute-force lockout
  if (user.lockedUntil && user.lockedUntil > now) {
    const remainingSec = Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 1000);
    await prisma.loginHistory.create({
      data: {
        userId: user.id,
        emailAttempted: user.email,
        success: false,
        failureReason: 'ACCOUNT_LOCKED_BRUTE_FORCE',
        ipAddress: ip,
        userAgent: userAgent?.slice(0, 255) ?? null,
      },
    });
    return NextResponse.json(
      {
        error: `Account is temporarily locked due to repeated failed login attempts. Try again in ${remainingSec}s.`,
      },
      { status: 423 }
    );
  }

  // Verify Argon2id password hash
  const passwordValid = verifyPassword(password, user.passwordHash);
  if (!passwordValid) {
    const nextFailed = user.failedLoginAttempts + 1;
    const lockUntil =
      nextFailed >= MAX_FAILED_ATTEMPTS ? new Date(now.getTime() + LOCKOUT_DURATION_MS) : null;

    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: nextFailed,
        lockedUntil: lockUntil,
      },
    });

    await prisma.loginHistory.create({
      data: {
        userId: user.id,
        emailAttempted: user.email,
        success: false,
        failureReason: lockUntil ? 'LOCKED_AFTER_MAX_ATTEMPTS' : 'INVALID_PASSWORD',
        ipAddress: ip,
        userAgent: userAgent?.slice(0, 255) ?? null,
      },
    });

    await writeAuditLog({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'USER_LOGIN_FAILED',
      targetType: 'USER',
      targetId: user.id,
      ipAddress: ip,
      metadata: { failedLoginAttempts: nextFailed, locked: Boolean(lockUntil) },
    });

    return NextResponse.json({ error: 'Invalid credentials.' }, { status: 401 });
  }

  // Enforce Account Status AFTER password verification so attackers cannot enumerate status without password
  if (user.status !== 'ACTIVE') {
    await prisma.loginHistory.create({
      data: {
        userId: user.id,
        emailAttempted: user.email,
        success: false,
        failureReason: `ACCOUNT_${user.status}`,
        ipAddress: ip,
        userAgent: userAgent?.slice(0, 255) ?? null,
      },
    });
    await writeAuditLog({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'USER_LOGIN_BLOCKED_INACTIVE_STATUS',
      targetType: 'USER',
      targetId: user.id,
      ipAddress: ip,
      metadata: { status: user.status },
    });
    return NextResponse.json(
      {
        error: `Account access denied: your account is currently ${user.status}. Please contact a Super Administrator.`,
      },
      { status: 403 }
    );
  }

  // Enforce TOTP MFA if enabled on the account
  let mfaVerified = false;
  if (user.mfaEnabled) {
    if (!user.mfaSecretEncrypted) {
      return NextResponse.json({ error: 'Multi-factor authentication is unavailable for this account.' }, { status: 403 });
    }

    if (!totpCode || !totpCode.trim()) {
      return NextResponse.json(
        {
          error: 'Multi-factor authentication (TOTP) code is required for this account.',
          mfaRequired: true,
        },
        { status: 401 }
      );
    }

    const decryptedTotpSecret = decryptSecret(user.mfaSecretEncrypted);
    const isTotpValid = verifyTotpCode(decryptedTotpSecret, totpCode);
    let isRecoveryValid = false;

    if (!isTotpValid && user.mfaRecoveryCodesHash) {
      try {
        const storedHashes = JSON.parse(user.mfaRecoveryCodesHash) as string[];
        const recoveryCheck = verifyAndConsumeRecoveryCode(totpCode, storedHashes);
        if (recoveryCheck.matched) {
          const claimed = await prisma.user.updateMany({
            where: { id: user.id, mfaRecoveryCodesHash: user.mfaRecoveryCodesHash },
            data: {
              mfaRecoveryCodesHash: JSON.stringify(recoveryCheck.remainingHashes),
            },
          });
          isRecoveryValid = claimed.count === 1;
        }
      } catch {
        // Ignore malformed recovery array
      }
    }

    if (!isTotpValid && !isRecoveryValid) {
      await prisma.loginHistory.create({
        data: {
          userId: user.id,
          emailAttempted: user.email,
          success: false,
          failureReason: 'INVALID_MFA_CODE',
          ipAddress: ip,
          userAgent: userAgent?.slice(0, 255) ?? null,
        },
      });
      await writeAuditLog({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        action: 'USER_LOGIN_MFA_FAILED',
        targetType: 'USER',
        targetId: user.id,
        ipAddress: ip,
      });
      return NextResponse.json(
        { error: 'Invalid two-factor authentication code.', mfaRequired: true },
        { status: 401 }
      );
    }
    mfaVerified = true;
  }

  // Successful login: reset failed attempts, update timestamps, issue DB session
  const updatedUser = await prisma.user.update({
    where: { id: user.id },
    data: {
      failedLoginAttempts: 0,
      lockedUntil: null,
      lastLoginAt: now,
      lastActivityAt: now,
    },
  });

  const { rawToken, maxAgeSeconds } = await createDatabaseSession({
    userId: updatedUser.id,
    ipAddress: ip,
    userAgent,
    mfaVerified,
    remember: parsed.data.remember === true,
  });

  await prisma.loginHistory.create({
    data: {
      userId: updatedUser.id,
      emailAttempted: updatedUser.email,
      success: true,
      ipAddress: ip,
      userAgent: userAgent?.slice(0, 255) ?? null,
    },
  });

  await writeAuditLog({
    actorId: updatedUser.id,
    actorEmail: updatedUser.email,
    actorRole: updatedUser.role,
    action: 'USER_LOGIN_SUCCESS',
    targetType: 'USER',
    targetId: updatedUser.id,
    ipAddress: ip,
  });

  const safeUser = toSafeUser(updatedUser);
  const response = NextResponse.json(
    {
      authenticated: true,
      user: {
        ...safeUser,
        username: safeUser.email,
      },
      token: rawToken,
    },
    { status: 200 }
  );

  const isHttps =
    process.env.NODE_ENV === 'production' || req.nextUrl.protocol === 'https:';

  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: rawToken,
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps,
    path: '/',
    maxAge: maxAgeSeconds ?? SESSION_DURATION_SECONDS,
  });

  return response;
}
