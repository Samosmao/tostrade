import { MarketSymbolSchema, FeedError } from '@/lib/market/twelveDataLive';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { computeAllIndicators } from '@/lib/indicators/engine';
import { DataUnavailableError, defaultProviderManager } from '@/lib/market/providerManager';
import { checkRateLimit, getClientIp } from '@/lib/security/rateLimit';
import { TimeframeSchema } from '@/types/market';
import { isSymbolEnabled } from '@/lib/market/enabledSymbols';
import { isDeskSymbol } from '@/lib/market/symbols';

const QuerySchema = z.object({
  symbol: MarketSymbolSchema,
  timeframe: TimeframeSchema.default('M15'),
  limit: z.coerce.number().int().min(30).max(500).default(250),
  preferredProvider: z.enum(['binance', 'twelvedata', 'secondary', 'tertiary', 'demo']).optional(),
  allowDemoFallback: z
    .string()
    .optional()
    .default('true')
    .transform((v) => v !== 'false' && v !== '0'),
  forceRefresh: z
    .string()
    .optional()
    .default('false')
    .transform((v) => v === 'true' || v === '1'),
});

export async function GET(req: NextRequest) {
  const ip = getClientIp(req);
  const rl = checkRateLimit(ip, 'MARKET_DATA');
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Rate limit exceeded for market data endpoint.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } }
    );
  }

  const { searchParams } = new URL(req.url);
  const parsed = QuerySchema.safeParse({
    symbol: searchParams.get('symbol') ?? undefined,
    timeframe: searchParams.get('timeframe') ?? 'M15',
    limit: searchParams.get('limit') ?? '250',
    preferredProvider: searchParams.get('preferredProvider') || undefined,
    allowDemoFallback: searchParams.get('allowDemoFallback') ?? 'true',
    forceRefresh: searchParams.get('forceRefresh') ?? 'false',
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid query parameters.', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { symbol, timeframe, limit, preferredProvider, allowDemoFallback, forceRefresh } = parsed.data;

  if (isDeskSymbol(symbol) && !(await isSymbolEnabled(symbol))) {
    return NextResponse.json({ error: 'MARKET_OFF', message: 'This market is switched off.' }, { status: 403 });
  }

  try {
    const dataset = await defaultProviderManager.getMarketDataset({ symbol,
      timeframe,
      limit,
      preferredProvider,
      allowDemoFallback,
      forceRefresh,
    });

    const indicators = computeAllIndicators(dataset.candles, {priceUnit:symbol==='XAU/USD'?.01:10 ** -(dataset.digits??5)});

    return NextResponse.json(
      {
        ...dataset,
        indicators,
      },
      { status: 200 }
    );
  } catch (err) {
    if(err instanceof FeedError) return NextResponse.json({error:err.status,liveState:err.status},{status:err.status==='RATE_LIMITED'?429:503,headers:{'Retry-After':'60'}});
    if (err instanceof DataUnavailableError) {
      return NextResponse.json(
        {
          error: 'DATA UNAVAILABLE',
          message: err.message,
          providerErrors: err.providerErrors,
          providerHealth: err.providerHealth,
        },
        { status: 503 }
      );
    }
    return NextResponse.json(
      {
        error: 'DATA UNAVAILABLE',
        message: err instanceof Error ? err.message : 'Unexpected market data failure.',
      },
      { status: 500 }
    );
  }
}
