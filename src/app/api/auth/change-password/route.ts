import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma, toSafeUser } from '@/lib/db/prisma';
import { writeAuditLog } from '@/lib/security/audit';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { hashPassword, validatePasswordStrength, verifyPassword } from '@/lib/security/password';
import { checkRateLimit, getClientIp } from '@/lib/security/rateLimit';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';

const ChangePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required.').max(128),
  newPassword: z.string().min(1, 'New password is required.').max(128),
  confirmPassword: z.string().min(1, 'Please confirm your new password.').max(128),
});

export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) {
    return NextResponse.json({ error: 'CSRF origin verification failed.' }, { status: 403 });
  }

  const dbActor = await getAuthenticatedDatabaseActor(req);
  if (!dbActor) {
    return NextResponse.json({ error: 'Unauthorized. Please sign in first.' }, { status: 401 });
  }

  const ip = getClientIp(req);
  const rl = checkRateLimit('change-pw:' + dbActor.user.id + ':' + ip, 'AUTH');
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many password attempts. Please wait a minute and try again.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } },
    );
  }

  const body = await parseSafeJsonBody(req);
  const parsed = ChangePasswordSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid password fields.' },
      { status: 400 },
    );
  }

  const { currentPassword, newPassword, confirmPassword } = parsed.data;
  if (newPassword !== confirmPassword) {
    return NextResponse.json({ error: 'New password and confirmation do not match.' }, { status: 400 });
  }

  const validCurrent = verifyPassword(currentPassword, dbActor.user.passwordHash);
  if (!validCurrent) {
    return NextResponse.json({ error: 'Current password is incorrect.' }, { status: 400 });
  }

  if (newPassword === currentPassword) {
    return NextResponse.json(
      { error: 'New password must be different from your current/temporary password.' },
      { status: 400 },
    );
  }

  const strength = validatePasswordStrength(newPassword);
  if (!strength.valid) {
    return NextResponse.json({ error: strength.error ?? 'Password is too weak.' }, { status: 400 });
  }

  const updated = await prisma.user.update({
    where: { id: dbActor.user.id },
    data: {
      passwordHash: hashPassword(newPassword),
      mustChangePassword: false,
      failedLoginAttempts: 0,
      lockedUntil: null,
    },
  });

  await writeAuditLog({
    actorId: updated.id,
    actorEmail: updated.email,
    actorRole: updated.role,
    action: 'USER_PASSWORD_CHANGED',
    category: 'AUTH',
    targetType: 'User',
    targetId: updated.id,
    summary: dbActor.user.mustChangePassword
      ? 'User replaced temporary password on first login.'
      : 'User changed password from Settings.',
    ipAddress: ip,
    userAgent: req.headers.get('user-agent') ?? undefined,
  }).catch(() => null);

  const safeUser = toSafeUser(updated);
  return NextResponse.json({
    ok: true,
    user: {
      ...safeUser,
      username: safeUser.email,
      expiresAt: dbActor.session.expiresAt.getTime(),
    },
  });
}
