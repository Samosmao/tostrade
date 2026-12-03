import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { runHistoricalBacktest } from '@/lib/backtest/backtestEngine';
import { defaultProviderManager } from '@/lib/market/providerManager';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';

const RunSchema = z.object({
  timeframe: z.enum(['M1', 'M5', 'M15', 'H1', 'H4']).default('M15'),
  limit: z.number().int().min(60).max(500).default(250),
  initialBalance: z.number().positive().max(1_000_000).default(10000),
  riskPerTradePct: z.number().positive().max(5).default(1.0),
  minimumRules: z.number().int().min(1).max(5).default(4),
  stopAtr: z.number().min(0.5).max(5).default(1.5),
  targetR: z.number().min(1).max(5).default(2.0),
});

export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) return NextResponse.json({ error: 'CSRF failed.' }, { status: 403 });
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });

  const body = await parseSafeJsonBody(req, 8192);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
  const parsed = RunSchema.safeParse(body.data);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid backtest parameters.' }, { status: 400 });

  const dataset = await defaultProviderManager.getMarketDataset({
    symbol: 'XAU/USD',
    timeframe: parsed.data.timeframe,
    limit: parsed.data.limit,
    allowDemoFallback: true,
  });

  const summary = runHistoricalBacktest({
    candles: dataset.candles,
    timeframe: parsed.data.timeframe,
    initialBalance: parsed.data.initialBalance,
    riskPerTradePct: parsed.data.riskPerTradePct,
    minimumRules: parsed.data.minimumRules,
    stopAtr: parsed.data.stopAtr,
    targetR: parsed.data.targetR,
  });

  return NextResponse.json({
    summary,
    provider: dataset.providerName,
    isDemoData: dataset.isDemo,
  });
}
