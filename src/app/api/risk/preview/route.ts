import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db/prisma';
import { evaluateOrderRisk } from '@/lib/risk/riskEngine';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';

const PreviewSchema = z.object({
  accountId: z.string().min(1),
  riskProfileId: z.string().optional(),
  symbol: z.string().default('XAUUSD'),
  side: z.enum(['BUY', 'SELL']),
  entryPrice: z.number().positive(),
  stopLoss: z.number().positive(),
  takeProfit: z.number().positive(),
  spreadPoints: z.number().nonnegative().default(25),
});

export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) {
    return NextResponse.json({ error: 'CSRF origin verification failed.' }, { status: 403 });
  }
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  }

  const body = await parseSafeJsonBody(req, 16384);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });

  const parsed = PreviewSchema.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid preview payload.', details: parsed.error.flatten() }, { status: 400 });
  }

  const d = parsed.data;
  const account = await prisma.tradingAccount.findFirst({
    where: { id: d.accountId, userId: actor.user.id },
  });
  if (!account) return NextResponse.json({ error: 'Trading account not found.' }, { status: 404 });

  const riskProfile = await prisma.riskProfile.findFirst({
    where: d.riskProfileId ? { id: d.riskProfileId, userId: actor.user.id } : { userId: actor.user.id },
  });
  if (!riskProfile) return NextResponse.json({ error: 'RiskProfile not found.' }, { status: 404 });

  const openPositionsCount = await prisma.position.count({
    where: { accountId: account.id, status: 'OPEN' },
  });

  const result = evaluateOrderRisk({
    symbol: d.symbol,
    side: d.side,
    entryPrice: d.entryPrice,
    stopLoss: d.stopLoss,
    takeProfit: d.takeProfit,
    spreadPoints: d.spreadPoints,
    openPositionsCount,
    account: {
      accountMode: account.accountMode,
      liveExecutionEnabled: account.liveExecutionEnabled,
      balance: account.balance,
      equity: account.equity,
      peakEquity: Math.max(account.balance, account.equity),
      dailyPnlUsd: 0,
      freeMargin: account.freeMargin,
      leverage: account.leverage,
      contractSize: account.contractSize,
      volumeMin: account.volumeMin,
      volumeMax: account.volumeMax,
      volumeStep: account.volumeStep,
    },
    riskProfile,
  });

  return NextResponse.json({ preview: result });
}
