import { NextRequest, NextResponse } from 'next/server';
import { authenticateBridgeRequest } from '@/lib/bridge/bridgeAuth';
import { prisma } from '@/lib/db/prisma';

export async function GET(req: NextRequest) {
  const auth = await authenticateBridgeRequest(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const now = new Date();
  const orders = await prisma.order.findMany({
    where: {
      accountId: auth.context.account.id,
      symbol: 'XAUUSD',
      approvalStatus: { in: ['APPROVED', 'AUTO_APPROVED'] },
      executionStatus: 'QUEUED',
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    orderBy: { createdAt: 'asc' },
    take: 10,
    select: {
      id: true,
      idempotencyKey: true,
      symbol: true,
      side: true,
      orderType: true,
      requestedLots: true,
      entryPrice: true,
      stopLoss: true,
      takeProfit: true,
      createdAt: true,
    },
  });

  return NextResponse.json({ orders });
}
