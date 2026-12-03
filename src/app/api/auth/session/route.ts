import { NextRequest, NextResponse } from 'next/server';
import { getServerEnv } from '@/lib/env';
import { ensureDefaultDatabaseRecords, prisma, toSafeUser } from '@/lib/db/prisma';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';

export async function GET(req: NextRequest) {
  await ensureDefaultDatabaseRecords().catch(() => null);
  const bootstrapAvailable = Boolean(getServerEnv().SUPER_ADMIN_BOOTSTRAP_SECRET) &&
    await prisma.systemSetting.findUnique({ where: { id: 'default' } })
      .then(async (settings) => settings?.bootstrapCompleted === false &&
        await prisma.user.count({ where: { role: 'SUPER_ADMIN' } }) === 0)
      .catch(() => false);

  const dbActor = await getAuthenticatedDatabaseActor(req);
  if (dbActor) {
    const safeUser = toSafeUser(dbActor.user);
    return NextResponse.json(
      {
        authenticated: true,
        bootstrapAvailable,
        user: {
          ...safeUser,
          username: safeUser.email,
          expiresAt: dbActor.session.expiresAt.getTime(),
        },
      },
      { status: 200 }
    );
  }

  return NextResponse.json({ authenticated: false, bootstrapAvailable, user: null });
}
