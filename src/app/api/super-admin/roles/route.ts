import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { requirePermission } from '@/lib/security/auth';
import { ROLE_DEFINITIONS } from '@/lib/security/rbac';

export async function GET(req: NextRequest) {
  const auth = await requirePermission(req, 'MANAGE_ROLES');
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const [superAdminCount, adminCount, userCount] = await Promise.all([
    prisma.user.count({ where: { role: 'SUPER_ADMIN' } }),
    prisma.user.count({ where: { role: 'ADMIN' } }),
    prisma.user.count({ where: { role: 'USER' } }),
  ]);

  const counts: Record<string, number> = {
    SUPER_ADMIN: superAdminCount,
    ADMIN: adminCount,
    USER: userCount,
  };

  return NextResponse.json(
    {
      roles: ROLE_DEFINITIONS.map((r) => ({
        ...r,
        userCount: counts[r.role] ?? 0,
      })),
    },
    { status: 200 }
  );
}
