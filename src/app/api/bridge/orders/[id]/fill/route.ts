import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticateBridgeRequest } from '@/lib/bridge/bridgeAuth';
import { prisma } from '@/lib/db/prisma';

const FillSchema = z.object({
  status: z.enum(['FILLED', 'PARTIAL', 'FAILED', 'CANCELLED']),
  mt5Ticket: z.string().min(1).max(64).optional(),
  fillPrice: z.number().positive().finite().optional(),
  filledLots: z.number().nonnegative().finite().optional(),
  rejectionReason: z.string().max(500).optional(),
});

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await authenticateBridgeRequest(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { id } = await context.params;
  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(auth.context.rawBody || '{}');
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
  }

  const parsed = FillSchema.safeParse(parsedBody);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid fill payload.', details: parsed.error.flatten() }, { status: 400 });
  }

  const order = await prisma.order.findFirst({
    where: { id, accountId: auth.context.account.id },
  });
  if (!order) {
    return NextResponse.json({ error: 'Order not found.' }, { status: 404 });
  }

  const d = parsed.data;
  const updated = await prisma.order.update({
    where: { id: order.id },
    data: {
      executionStatus: d.status,
      mt5Ticket: d.mt5Ticket ?? order.mt5Ticket,
      fillPrice: d.fillPrice ?? order.fillPrice,
      filledLots: d.filledLots ?? order.filledLots,
      rejectionReason: d.rejectionReason ?? order.rejectionReason,
    },
  });

  if ((d.status === 'FILLED' || d.status === 'PARTIAL') && d.mt5Ticket && d.fillPrice && d.filledLots) {
    await prisma.position.upsert({
      where: { mt5Ticket: d.mt5Ticket },
      update: {
        lots: d.filledLots,
        currentPrice: d.fillPrice,
      },
      create: {
        accountId: auth.context.account.id,
        orderId: order.id,
        mt5Ticket: d.mt5Ticket,
        symbol: 'XAUUSD',
        side: order.side,
        lots: d.filledLots,
        openPrice: d.fillPrice,
        currentPrice: d.fillPrice,
        stopLoss: order.stopLoss,
        takeProfit: order.takeProfit,
        status: 'OPEN',
        openedAt: new Date(),
      },
    });
  }

  await prisma.executionEvent.create({
    data: {
      accountId: auth.context.account.id,
      orderId: order.id,
      eventType: `ORDER_${d.status}`,
      payloadJson: JSON.stringify(d),
    },
  });

  return NextResponse.json({ ok: true, order: updated });
}
