import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';

export async function GET(req: NextRequest) {
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });

  const accounts = await prisma.tradingAccount.findMany({
    where: { userId: actor.user.id, accountMode: 'DEMO' },
    select: { id: true, balance: true, equity: true },
  });
  const accountIds = accounts.map((a) => a.id);

  const closedPositions = await prisma.position.findMany({
    where: { accountId: { in: accountIds }, status: 'CLOSED' },
    orderBy: { closedAt: 'asc' },
  });

  const totalTrades = closedPositions.length;
  const wins = closedPositions.filter((p) => (p.realizedPnl ?? 0) > 0);
  const losses = closedPositions.filter((p) => (p.realizedPnl ?? 0) <= 0);
  const grossProfit = wins.reduce((s, p) => s + (p.realizedPnl ?? 0), 0);
  const grossLoss = Math.abs(losses.reduce((s, p) => s + (p.realizedPnl ?? 0), 0));
  const netPnl = Number((grossProfit - grossLoss).toFixed(2));

  return NextResponse.json({
    sourceOfTruth: 'MT5_DEMO_BROKER_FILLS',
    totalTrades,
    winningTrades: wins.length,
    losingTrades: losses.length,
    winRate: totalTrades ? Number(((wins.length / totalTrades) * 100).toFixed(2)) : 0,
    profitFactor: grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : grossProfit > 0 ? 99 : 0,
    netPnlUsd: netPnl,
  });
}
