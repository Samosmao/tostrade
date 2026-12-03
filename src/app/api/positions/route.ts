import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';

export async function GET(req: NextRequest) {
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });

  const accounts = await prisma.tradingAccount.findMany({
    where: { userId: actor.user.id },
    select: { id: true },
  });
  const ids = accounts.map((a) => a.id);

  const positions = await prisma.position.findMany({
    where: { accountId: { in: ids } },
    orderBy: { openedAt: 'desc' },
    take: 50,
  });

  return NextResponse.json({ positions });
}
