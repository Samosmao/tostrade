import { NextRequest, NextResponse } from 'next/server';
import { authenticateBridgeRequest } from '@/lib/bridge/bridgeAuth';
import { prisma } from '@/lib/db/prisma';

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await authenticateBridgeRequest(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { id } = await context.params;
  const order = await prisma.order.findFirst({
    where: { id, accountId: auth.context.account.id },
  });
  if (!order) {
    return NextResponse.json({ error: 'Order not found.' }, { status: 404 });
  }

  if (order.executionStatus !== 'QUEUED') {
    return NextResponse.json({ ok: true, order });
  }

  const updated = await prisma.order.update({
    where: { id: order.id },
    data: { executionStatus: 'SENT_TO_BRIDGE' },
  });

  await prisma.executionEvent.create({
    data: {
      accountId: auth.context.account.id,
      orderId: order.id,
      eventType: 'ORDER_SENT_TO_BRIDGE',
      payloadJson: JSON.stringify({ bridgeHostId: auth.context.bridgeHostId }),
    },
  });

  return NextResponse.json({ ok: true, order: updated });
}
