import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getServerEnv } from '@/lib/env';
import { ensureDefaultDatabaseRecords, prisma, toSafeUser } from '@/lib/db/prisma';
import { writeAuditLog } from '@/lib/security/audit';
import {
  SESSION_COOKIE_NAME,
  SESSION_DURATION_SECONDS,
  createDatabaseSession,
  verifyBootstrapSecret,
} from '@/lib/security/auth';
import { hashPassword, validatePasswordStrength } from '@/lib/security/password';
import { checkRateLimit, getClientIp } from '@/lib/security/rateLimit';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';

const BootstrapRequestSchema = z.object({
  bootstrapSecret: z.string().min(8).max(256),
  fullName: z.string().min(2).max(100),
  email: z.string().email().max(160),
  password: z.string().min(10).max(128),
});

export async function GET() {
  await ensureDefaultDatabaseRecords();
  const [superAdminCount, sysSetting] = await Promise.all([
    prisma.user.count({ where: { role: 'SUPER_ADMIN' } }),
    prisma.systemSetting.findUnique({ where: { id: 'default' } }),
  ]);

  const isLocked = superAdminCount > 0 || Boolean(sysSetting?.bootstrapCompleted);

  return NextResponse.json(
    {
      bootstrapAvailable: Boolean(getServerEnv().SUPER_ADMIN_BOOTSTRAP_SECRET) && !isLocked,
      superAdminExists: superAdminCount > 0,
      bootstrapCompleted: Boolean(sysSetting?.bootstrapCompleted),
    },
    { status: 200 }
  );
}

export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) {
    return NextResponse.json({ error: 'CSRF origin check failed.' }, { status: 403 });
  }

  if (!getServerEnv().SUPER_ADMIN_BOOTSTRAP_SECRET) {
    return NextResponse.json({ error: 'Super Admin bootstrap is disabled.' }, { status: 403 });
  }

  const ip = getClientIp(req);
  const rl = checkRateLimit(ip, 'AUTH_LOGIN');
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many bootstrap attempts. Please wait before retrying.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } }
    );
  }

  await ensureDefaultDatabaseRecords();

  const [existingSuperAdmins, sysSetting] = await Promise.all([
    prisma.user.count({ where: { role: 'SUPER_ADMIN' } }),
    prisma.systemSetting.findUnique({ where: { id: 'default' } }),
  ]);

  if (existingSuperAdmins > 0 || sysSetting?.bootstrapCompleted) {
    await writeAuditLog({
      action: 'BOOTSTRAP_ATTEMPT_BLOCKED_ALREADY_INITIALIZED',
      targetType: 'SYSTEM_AUTH',
      ipAddress: ip,
      metadata: {
        reason: 'Super Admin already exists or bootstrapCompleted flag is locked',
        existingSuperAdmins,
        bootstrapCompleted: Boolean(sysSetting?.bootstrapCompleted),
      },
    });
    return NextResponse.json(
      {
        error:
          'One-time Super Admin bootstrap has already been completed and is permanently locked.',
      },
      { status: 403 }
    );
  }

  const bodyResult = await parseSafeJsonBody(req, 8192);
  if (!bodyResult.ok) {
    return NextResponse.json({ error: bodyResult.error }, { status: bodyResult.status });
  }

  const parsed = BootstrapRequestSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid bootstrap payload.', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { bootstrapSecret, fullName, email, password } = parsed.data;

  if (!verifyBootstrapSecret(bootstrapSecret)) {
    await writeAuditLog({
      action: 'BOOTSTRAP_SECRET_REJECTED',
      targetType: 'SYSTEM_AUTH',
      ipAddress: ip,
      metadata: { attemptedEmail: email.toLowerCase().trim() },
    });
    return NextResponse.json({ error: 'Invalid Super Admin bootstrap secret.' }, { status: 403 });
  }

  const pwCheck = validatePasswordStrength(password);
  if (!pwCheck.valid) {
    return NextResponse.json({ error: pwCheck.error }, { status: 400 });
  }

  const normalizedEmail = email.toLowerCase().trim();
  const passwordHash = hashPassword(password);
  const now = new Date();

  const createdUser = await prisma.$transaction(async (tx) => {
    const claim = await tx.systemSetting.updateMany({
      where: { id: 'default', bootstrapCompleted: false },
      data: { bootstrapCompleted: true },
    });
    if (claim.count !== 1) return null;

    return tx.user.upsert({
      where: { email: normalizedEmail },
      update: {
        fullName: fullName.trim(),
        passwordHash,
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
        lastLoginAt: now,
        lastActivityAt: now,
      },
      create: {
        fullName: fullName.trim(),
        email: normalizedEmail,
        passwordHash,
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
        lastLoginAt: now,
        lastActivityAt: now,
      },
    });
  });

  if (!createdUser) {
    return NextResponse.json({ error: 'Super Admin bootstrap is already locked.' }, { status: 403 });
  }

  const userAgent = req.headers.get('user-agent');
  const { rawToken } = await createDatabaseSession({
    userId: createdUser.id,
    ipAddress: ip,
    userAgent,
  });

  await prisma.loginHistory.create({
    data: {
      userId: createdUser.id,
      emailAttempted: normalizedEmail,
      success: true,
      ipAddress: ip,
      userAgent: userAgent?.slice(0, 255) ?? null,
    },
  });

  await writeAuditLog({
    actorId: createdUser.id,
    actorEmail: createdUser.email,
    actorRole: createdUser.role,
    action: 'SUPER_ADMIN_BOOTSTRAP_INITIALIZED',
    targetType: 'USER',
    targetId: createdUser.id,
    ipAddress: ip,
    metadata: {
      fullName: createdUser.fullName,
      email: createdUser.email,
      bootstrapCompleted: true,
    },
  });

  const safeUser = toSafeUser(createdUser);
  const response = NextResponse.json(
    {
      authenticated: true,
      user: {
        ...safeUser,
        username: safeUser.email,
      },
      token: rawToken,
    },
    { status: 201 }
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
    maxAge: SESSION_DURATION_SECONDS,
  });

  return response;
}
