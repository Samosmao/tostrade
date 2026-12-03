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
  const order = await prisma.order.findFirst({
    where: { id, userId: actor.user.id },
    include: { account: true },
  });
  if (!order) return NextResponse.json({ error: 'Order not found.' }, { status: 404 });

  if (order.account.accountMode !== 'DEMO' || order.account.liveExecutionEnabled) {
    return NextResponse.json({ error: 'Real-money accounts are prohibited.' }, { status: 403 });
  }
  if (order.approvalStatus !== 'PENDING_APPROVAL') {
    return NextResponse.json({ error: `Order is already ${order.approvalStatus}.` }, { status: 409 });
  }

  const updated = await prisma.order.update({
    where: { id: order.id },
    data: {
      approvalStatus: 'APPROVED',
      approvedByUserId: actor.user.id,
      approvedAt: new Date(),
    },
  });

  await prisma.executionEvent.create({
    data: {
      accountId: order.accountId,
      orderId: order.id,
      eventType: 'ORDER_MANUALLY_APPROVED',
      payloadJson: JSON.stringify({ approvedByUserId: actor.user.id }),
    },
  });

  return NextResponse.json({ ok: true, order: updated });
}
