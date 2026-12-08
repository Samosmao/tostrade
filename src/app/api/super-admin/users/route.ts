import { AccountStatus, Prisma, UserRole } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma, toSafeUser } from '@/lib/db/prisma';
import { writeAuditLog } from '@/lib/security/audit';
import { requirePermission } from '@/lib/security/auth';
import { hashPassword, validatePasswordStrength } from '@/lib/security/password';
import { getClientIp } from '@/lib/security/rateLimit';
import { canActorManageTargetRole } from '@/lib/security/rbac';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';

const CreateUserSchema = z.object({
  fullName: z.string().min(2).max(100),
  email: z.string().email().max(160),
  password: z.string().min(10).max(128),
  role: z.enum(['SUPER_ADMIN', 'ADMIN', 'USER']).default('USER'),
  status: z.enum(['ACTIVE', 'SUSPENDED', 'DISABLED']).default('ACTIVE'),
  aiAccessAllowed: z.boolean().default(true),
  aiQuotaOverride: z.number().int().min(0).max(10000).nullable().optional(),
});

export async function GET(req: NextRequest) {
  const auth = await requirePermission(req, 'VIEW_USER_MANAGEMENT');
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { searchParams } = new URL(req.url);
  const search = searchParams.get('search')?.trim() ?? '';
  const roleFilter = searchParams.get('role') as UserRole | null;
  const statusFilter = searchParams.get('status') as AccountStatus | null;

  const where: Prisma.UserWhereInput = {};

  if (search) {
    where.OR = [
      { fullName: { contains: search, mode: 'insensitive' } },
      { email: { contains: search, mode: 'insensitive' } },
    ];
  }

  if (roleFilter && ['SUPER_ADMIN', 'ADMIN', 'USER'].includes(roleFilter)) {
    where.role = roleFilter;
  }

  if (statusFilter && ['ACTIVE', 'SUSPENDED', 'DISABLED'].includes(statusFilter)) {
    where.status = statusFilter;
  }

  const users = await prisma.user.findMany({
    where,
    orderBy: [{ role: 'asc' }, { createdAt: 'desc' }],
    include: {
      _count: {
        select: {
          sessions: {
            where: { revokedAt: null, expiresAt: { gt: new Date() } },
          },
          loginHistory: true,
        },
      },
      loginHistory: {
        orderBy: { createdAt: 'desc' },
        take: 8,
      },
    },
  });

  const safeUsers = users.map((u) => ({
    ...toSafeUser(u),
    activeSessionsCount: u._count.sessions,
    totalLoginEvents: u._count.loginHistory,
    recentLoginHistory: u.loginHistory.map((lh) => ({
      id: lh.id,
      emailAttempted: lh.emailAttempted,
      success: lh.success,
      failureReason: lh.failureReason,
      ipAddress: lh.ipAddress,
      userAgent: lh.userAgent,
      createdAt: lh.createdAt.toISOString(),
    })),
  }));

  return NextResponse.json({ users: safeUsers }, { status: 200 });
}

export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) {
    return NextResponse.json({ error: 'CSRF origin check failed.' }, { status: 403 });
  }

  const auth = await requirePermission(req, 'MANAGE_STANDARD_USERS');
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const bodyResult = await parseSafeJsonBody(req, 16384);
  if (!bodyResult.ok) {
    return NextResponse.json({ error: bodyResult.error }, { status: bodyResult.status });
  }

  const parsed = CreateUserSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid user creation payload.', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { fullName, email, password, role, status, aiAccessAllowed, aiQuotaOverride } = parsed.data;
  const actor = auth.actor.user;
  const ip = getClientIp(req);

  // Prevent privilege escalation: ADMIN cannot create SUPER_ADMIN or ADMIN accounts
  if (!canActorManageTargetRole(actor.role, role)) {
    await writeAuditLog({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'PRIVILEGE_ESCALATION_BLOCKED_CREATE_USER',
      targetType: 'USER',
      ipAddress: ip,
      metadata: { attemptedRole: role, targetEmail: email },
    });
    return NextResponse.json(
      {
        error: `Forbidden: role ${actor.role} cannot create accounts with role ${role}.`,
      },
      { status: 403 }
    );
  }

  const pwCheck = validatePasswordStrength(password);
  if (!pwCheck.valid) {
    return NextResponse.json({ error: pwCheck.error }, { status: 400 });
  }

  const normalizedEmail = email.toLowerCase().trim();
  const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (existing) {
    return NextResponse.json(
      { error: `A user account with email "${normalizedEmail}" already exists.` },
      { status: 409 }
    );
  }

  const passwordHash = hashPassword(password);
  const created = await prisma.user.create({
    data: {
      fullName: fullName.trim(),
      email: normalizedEmail,
      passwordHash,
      mustChangePassword: true,
      role,
      status,
      aiAccessAllowed,
      aiQuotaOverride: aiQuotaOverride ?? null,
    },
  });

  await writeAuditLog({
    actorId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'USER_CREATED',
    targetType: 'USER',
    targetId: created.id,
    ipAddress: ip,
    metadata: {
      createdEmail: created.email,
      createdRole: created.role,
      createdStatus: created.status,
    },
  });

  return NextResponse.json({ user: toSafeUser(created) }, { status: 201 });
}
