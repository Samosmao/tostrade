import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticateBridgeRequest } from '@/lib/bridge/bridgeAuth';
import { prisma } from '@/lib/db/prisma';

const SyncSchema = z.object({
  positions: z.array(
    z.object({
      mt5Ticket: z.string().min(1).max(64),
      symbol: z.string().min(1),
      side: z.enum(['BUY', 'SELL']),
      lots: z.number().positive(),
      openPrice: z.number().positive(),
      currentPrice: z.number().positive(),
      stopLoss: z.number().positive().nullable().optional(),
      takeProfit: z.number().positive().nullable().optional(),
      unrealizedPnl: z.number(),
      swap: z.number().optional(),
      commission: z.number().optional(),
      openedAt: z.string().datetime(),
    })
  ),
  closedDeals: z
    .array(
      z.object({
        mt5Ticket: z.string().min(1).max(64),
        closePrice: z.number().positive(),
        realizedPnl: z.number(),
        closedAt: z.string().datetime(),
      })
    )
    .optional()
    .default([]),
});

export async function POST(req: NextRequest) {
  const auth = await authenticateBridgeRequest(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(auth.context.rawBody || '{}');
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
  }

  const parsed = SyncSchema.safeParse(parsedBody);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid sync payload.', details: parsed.error.flatten() }, { status: 400 });
  }

  const xauPositions = parsed.data.positions.filter(
    (p) => p.symbol.replace('/', '').toUpperCase() === 'XAUUSD'
  );

  for (const pos of xauPositions) {
    await prisma.position.upsert({
      where: { mt5Ticket: pos.mt5Ticket },
      update: {
        lots: pos.lots,
        currentPrice: pos.currentPrice,
        stopLoss: pos.stopLoss ?? null,
        takeProfit: pos.takeProfit ?? null,
        unrealizedPnl: pos.unrealizedPnl,
        swap: pos.swap ?? 0,
        commission: pos.commission ?? 0,
        status: 'OPEN',
      },
      create: {
        accountId: auth.context.account.id,
        mt5Ticket: pos.mt5Ticket,
        symbol: 'XAUUSD',
        side: pos.side,
        lots: pos.lots,
        openPrice: pos.openPrice,
        currentPrice: pos.currentPrice,
        stopLoss: pos.stopLoss ?? null,
        takeProfit: pos.takeProfit ?? null,
        unrealizedPnl: pos.unrealizedPnl,
        swap: pos.swap ?? 0,
        commission: pos.commission ?? 0,
        status: 'OPEN',
        openedAt: new Date(pos.openedAt),
      },
    });
  }

  for (const deal of parsed.data.closedDeals) {
    const existing = await prisma.position.findUnique({ where: { mt5Ticket: deal.mt5Ticket } });
    if (existing && existing.status !== 'CLOSED') {
      const closed = await prisma.position.update({
        where: { id: existing.id },
        data: {
          status: 'CLOSED',
          closePrice: deal.closePrice,
          realizedPnl: deal.realizedPnl,
          closedAt: new Date(deal.closedAt),
        },
      });
      await prisma.tradeJournalEntry.upsert({
        where: { positionId: closed.id },
        update: {},
        create: {
          userId: auth.context.account.userId,
          positionId: closed.id,
          setupTag: 'MT5_DEMO_SYNC',
        },
      });
    }
  }

  return NextResponse.json({
    ok: true,
    syncedOpen: xauPositions.length,
    syncedClosed: parsed.data.closedDeals.length,
  });
}
