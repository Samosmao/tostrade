import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma, toSafeUser } from '@/lib/db/prisma';
import { writeAuditLog } from '@/lib/security/audit';
import { requirePermission } from '@/lib/security/auth';
import { hashPassword, validatePasswordStrength } from '@/lib/security/password';
import { getClientIp } from '@/lib/security/rateLimit';
import { canActorManageTargetRole } from '@/lib/security/rbac';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';
import { generateRandomHexToken, sha256Hex } from '@/lib/security/totp';

const UpdateUserSchema = z.object({
  action: z
    .enum([
      'UPDATE_PROFILE',
      'CHANGE_ROLE',
      'CHANGE_STATUS',
      'RESET_PASSWORD',
      'GENERATE_RESET_TOKEN',
      'REVOKE_SESSIONS',
    ])
    .default('UPDATE_PROFILE'),
  fullName: z.string().min(2).max(100).optional(),
  email: z.string().email().max(160).optional(),
  role: z.enum(['SUPER_ADMIN', 'ADMIN', 'USER']).optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED', 'DISABLED']).optional(),
  newPassword: z.string().min(10).max(128).optional(),
  aiAccessAllowed: z.boolean().optional(),
  aiQuotaOverride: z.number().int().min(0).max(10000).nullable().optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!verifySameOriginCsrf(req)) {
    return NextResponse.json({ error: 'CSRF origin check failed.' }, { status: 403 });
  }

  const auth = await requirePermission(req, 'MANAGE_STANDARD_USERS');
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { id: targetUserId } = await context.params;
  const actor = auth.actor.user;
  const ip = getClientIp(req);

  const targetUser = await prisma.user.findUnique({ where: { id: targetUserId } });
  if (!targetUser) {
    return NextResponse.json({ error: 'Target user account not found.' }, { status: 404 });
  }

  // Enforce RBAC hierarchy: ADMIN cannot modify SUPER_ADMIN or ADMIN accounts
  if (!canActorManageTargetRole(actor.role, targetUser.role)) {
    await writeAuditLog({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'PRIVILEGE_ESCALATION_BLOCKED_MODIFY_USER',
      targetType: 'USER',
      targetId: targetUser.id,
      ipAddress: ip,
      metadata: { targetEmail: targetUser.email, targetRole: targetUser.role },
    });
    return NextResponse.json(
      {
        error: `Forbidden: role ${actor.role} is not permitted to modify ${targetUser.role} accounts.`,
      },
      { status: 403 }
    );
  }

  const bodyResult = await parseSafeJsonBody(req, 16384);
  if (!bodyResult.ok) {
    return NextResponse.json({ error: bodyResult.error }, { status: bodyResult.status });
  }

  const parsed = UpdateUserSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid user update payload.', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const payload = parsed.data;

  // Prevent privilege escalation when assigning a new role
  if (payload.role && !canActorManageTargetRole(actor.role, payload.role)) {
    await writeAuditLog({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'PRIVILEGE_ESCALATION_BLOCKED_ASSIGN_ROLE',
      targetType: 'USER',
      targetId: targetUser.id,
      ipAddress: ip,
      metadata: { attemptedRole: payload.role },
    });
    return NextResponse.json(
      { error: `Forbidden: role ${actor.role} cannot assign role ${payload.role}.` },
      { status: 403 }
    );
  }

  // Protect the final active SUPER_ADMIN from demotion, suspension, or deactivation
  const isDemotingSuperAdmin =
    targetUser.role === 'SUPER_ADMIN' && payload.role && payload.role !== 'SUPER_ADMIN';
  const isDeactivatingSuperAdmin =
    targetUser.role === 'SUPER_ADMIN' &&
    targetUser.status === 'ACTIVE' &&
    payload.status &&
    payload.status !== 'ACTIVE';

  if (isDemotingSuperAdmin || isDeactivatingSuperAdmin) {
    const activeSuperAdmins = await prisma.user.count({
      where: {
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
      },
    });

    if (activeSuperAdmins <= 1) {
      await writeAuditLog({
        actorId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'LAST_SUPER_ADMIN_PROTECTION_TRIGGERED',
        targetType: 'USER',
        targetId: targetUser.id,
        ipAddress: ip,
        metadata: {
          attemptedRole: payload.role ?? targetUser.role,
          attemptedStatus: payload.status ?? targetUser.status,
        },
      });
      return NextResponse.json(
        {
          error:
            'Safety Lock: Cannot demote, suspend, or disable the final active SUPER_ADMIN account.',
        },
        { status: 400 }
      );
    }
  }

  // Handle session revocation
  if (payload.action === 'REVOKE_SESSIONS') {
    const revoked = await prisma.session.updateMany({
      where: { userId: targetUser.id, revokedAt: null },
      data: {
        revokedAt: new Date(),
      },
    });

    await writeAuditLog({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'USER_SESSIONS_REVOKED',
      targetType: 'USER',
      targetId: targetUser.id,
      ipAddress: ip,
      metadata: { targetEmail: targetUser.email, revokedCount: revoked.count },
    });

    return NextResponse.json(
      {
        user: toSafeUser(targetUser),
        revokedSessionsCount: revoked.count,
        message: `Revoked ${revoked.count} active session(s) for ${targetUser.email}.`,
      },
      { status: 200 }
    );
  }

  // Handle one-time password reset token generation (safe reset flow without emailing plaintext passwords)
  if (payload.action === 'GENERATE_RESET_TOKEN') {
    const rawResetToken = generateRandomHexToken(24);
    const tokenHash = sha256Hex(rawResetToken);
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30 minutes

    await prisma.passwordResetToken.create({
      data: {
        userId: targetUser.id,
        tokenHash,
        createdByUserId: actor.id,
        expiresAt,
      },
    });

    await writeAuditLog({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'USER_PASSWORD_RESET_TOKEN_GENERATED',
      targetType: 'USER',
      targetId: targetUser.id,
      ipAddress: ip,
      metadata: { targetEmail: targetUser.email, expiresAt: expiresAt.toISOString() },
    });

    return NextResponse.json(
      {
        user: toSafeUser(targetUser),
        oneTimeResetToken: rawResetToken,
        expiresAt: expiresAt.toISOString(),
        message:
          'One-time password reset token generated (valid for 30 minutes). Share securely with the user.',
      },
      { status: 200 }
    );
  }

  // Handle direct secure password reset by administrator
  if (payload.action === 'RESET_PASSWORD' || payload.newPassword) {
    if (!payload.newPassword) {
      return NextResponse.json({ error: 'New password is required.' }, { status: 400 });
    }
    const pwCheck = validatePasswordStrength(payload.newPassword);
    if (!pwCheck.valid) {
      return NextResponse.json({ error: pwCheck.error }, { status: 400 });
    }

    const passwordHash = hashPassword(payload.newPassword);
    const updated = await prisma.user.update({
      where: { id: targetUser.id },
      data: {
        passwordHash,
        mustChangePassword: targetUser.id !== actor.user.id,
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });

    // Revoke existing sessions on password reset
    await prisma.session.updateMany({
      where: { userId: targetUser.id, revokedAt: null },
      data: {
        revokedAt: new Date(),
      },
    });

    await writeAuditLog({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'USER_PASSWORD_RESET',
      targetType: 'USER',
      targetId: targetUser.id,
      ipAddress: ip,
      metadata: { targetEmail: targetUser.email },
    });

    return NextResponse.json(
      {
        user: toSafeUser(updated),
        message: `Password securely updated with Argon2id and active sessions revoked for ${updated.email}.`,
      },
      { status: 200 }
    );
  }

  // Update profile, role, status, or AI access settings
  const updateData: {
    fullName?: string;
    email?: string;
    role?: 'SUPER_ADMIN' | 'ADMIN' | 'USER';
    status?: 'ACTIVE' | 'SUSPENDED' | 'DISABLED';
    aiAccessAllowed?: boolean;
    aiQuotaOverride?: number | null;
  } = {};

  if (payload.fullName !== undefined) updateData.fullName = payload.fullName.trim();
  if (payload.email !== undefined) updateData.email = payload.email.toLowerCase().trim();
  if (payload.role !== undefined) updateData.role = payload.role;
  if (payload.status !== undefined) updateData.status = payload.status;
  if (payload.aiAccessAllowed !== undefined) updateData.aiAccessAllowed = payload.aiAccessAllowed;
  if (payload.aiQuotaOverride !== undefined) updateData.aiQuotaOverride = payload.aiQuotaOverride;

  const updated = await prisma.user.update({
    where: { id: targetUser.id },
    data: updateData,
  });

  // If account was suspended or disabled, immediately revoke all active sessions
  if (payload.status && payload.status !== 'ACTIVE') {
    await prisma.session.updateMany({
      where: { userId: targetUser.id, revokedAt: null },
      data: {
        revokedAt: new Date(),
      },
    });
  }

  let auditAction = 'USER_UPDATED';
  if (payload.role && payload.role !== targetUser.role) {
    auditAction = 'USER_ROLE_CHANGED';
  } else if (payload.status && payload.status !== targetUser.status) {
    auditAction = `USER_STATUS_${payload.status}`;
  }

  await writeAuditLog({
    actorId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: auditAction,
    targetType: 'USER',
    targetId: updated.id,
    ipAddress: ip,
    metadata: {
      targetEmail: updated.email,
      previousRole: targetUser.role,
      newRole: updated.role,
      previousStatus: targetUser.status,
      newStatus: updated.status,
      aiAccessAllowed: updated.aiAccessAllowed,
    },
  });

  return NextResponse.json({ user: toSafeUser(updated) }, { status: 200 });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!verifySameOriginCsrf(req)) {
    return NextResponse.json({ error: 'CSRF origin check failed.' }, { status: 403 });
  }

  const auth = await requirePermission(req, 'MANAGE_ALL_USERS');
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { id: targetUserId } = await context.params;
  const actor = auth.actor.user;
  const ip = getClientIp(req);

  const targetUser = await prisma.user.findUnique({ where: { id: targetUserId } });
  if (!targetUser) {
    return NextResponse.json({ error: 'Target user account not found.' }, { status: 404 });
  }

  if (targetUser.role === 'SUPER_ADMIN') {
    const activeSuperAdmins = await prisma.user.count({
      where: { role: 'SUPER_ADMIN', status: 'ACTIVE' },
    });
    if (activeSuperAdmins <= 1) {
      return NextResponse.json(
        { error: 'Safety Lock: Cannot remove the final active SUPER_ADMIN account.' },
        { status: 400 }
      );
    }
  }

  if (targetUser.id === actor.id) {
    return NextResponse.json({ error: 'You cannot delete your own account.' }, { status: 400 });
  }

  // Auto trade rows hang off the member's trading accounts. Open trades must finish first: once the
  // account is gone nothing would watch those positions at the broker.
  const accountIds = (await prisma.tradingAccount.findMany({ where: { userId: targetUser.id }, select: { id: true } })).map((a) => a.id);
  if (accountIds.length) {
    const open = await prisma.autoTradeOrder.count({ where: { accountId: { in: accountIds }, status: { in: ['SENT', 'OPEN'] } } });
    if (open > 0) {
      return NextResponse.json(
        { error: `This member has ${open} auto trade order${open === 1 ? '' : 's'} still open. Wait until they close, then delete.` },
        { status: 409 }
      );
    }
  }

  await prisma.$transaction([
    prisma.autoTradeOrder.deleteMany({ where: { accountId: { in: accountIds } } }),
    prisma.autoTradeSetting.deleteMany({ where: { accountId: { in: accountIds } } }),
    prisma.user.delete({ where: { id: targetUser.id } }),
  ]);

  await writeAuditLog({
    actorId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'USER_DELETED',
    targetType: 'USER',
    targetId: targetUser.id,
    ipAddress: ip,
    metadata: { deletedEmail: targetUser.email, deletedRole: targetUser.role },
  });

  return NextResponse.json({ deleted: true, id: targetUser.id }, { status: 200 });
}
