import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { verifySameOriginCsrf } from '@/lib/security/sanitize';

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!verifySameOriginCsrf(req)) {
    return NextResponse.json({ error: 'CSRF origin verification failed.' }, { status: 403 });
  }
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });

  const { id } = await context.params;
  const host = await prisma.bridgeHost.findUnique({
    where: { id },
    include: { account: true },
  });
  if (!host || host.account.userId !== actor.user.id) {
    return NextResponse.json({ error: 'Bridge host not found.' }, { status: 404 });
  }

  await prisma.tradingAccount.update({
    where: { id: host.accountId },
    data: { activeBridgeHostId: host.id },
  });

  return NextResponse.json({ ok: true, activeBridgeHostId: host.id, hostType: host.hostType });
}
