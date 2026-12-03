import { MarketSymbolSchema, FeedError } from '@/lib/market/twelveDataLive';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { defaultProviderManager } from '@/lib/market/providerManager';
import { checkRateLimit, getClientIp } from '@/lib/security/rateLimit';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';
import { evaluateTechnicalSignal } from '@/lib/signals/generator';
import { getStrategyById } from '@/lib/strategies/presets';
import { TimeframeSchema } from '@/types/market';
import { StrategyConfigSchema } from '@/types/strategy';

const SignalEvaluationRequestSchema = z.object({
  symbol: MarketSymbolSchema,
  timeframe: TimeframeSchema.default('M15'),
  strategyId: z.string().optional(),
  customStrategy: StrategyConfigSchema.optional(),
  preferredProvider: z.enum(['binance', 'twelvedata', 'secondary', 'tertiary', 'demo']).optional(),
  allowDemoFallback: z.boolean().default(true),
});

export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) {
    return NextResponse.json({ error: 'CSRF origin verification failed.' }, { status: 403 });
  }

  const ip = getClientIp(req);
  const rl = checkRateLimit(ip, 'SIGNAL_EVAL');
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Rate limit exceeded for signal evaluation.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } }
    );
  }

  const bodyResult = await parseSafeJsonBody(req, 65536);
  if (!bodyResult.ok) {
    return NextResponse.json({ error: bodyResult.error }, { status: bodyResult.status });
  }

  const parsed = SignalEvaluationRequestSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid signal evaluation request.', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { symbol, timeframe, strategyId, customStrategy, preferredProvider, allowDemoFallback } =
    parsed.data;

  const strategy = customStrategy ?? getStrategyById(strategyId ?? 'preset-ema-trend');

  try {
    const activeDataset = await defaultProviderManager.getMarketDataset({ symbol,
      timeframe,
      limit: 250,
      preferredProvider,
      allowDemoFallback,
    });

    let htfCandles = activeDataset.candles;
    let htfUnavailable = false;
    if (strategy.trendConfirmationTimeframe !== timeframe) {
      try {
        const htfDataset = await defaultProviderManager.getMarketDataset({ symbol,
          timeframe: strategy.trendConfirmationTimeframe,
          limit: 220,
          preferredProvider: activeDataset.provider,
          allowDemoFallback,
        });
        htfCandles = htfDataset.candles;
        htfUnavailable = htfDataset.isStale;
      } catch {
        htfCandles = []; htfUnavailable = true;
      }
    }

    const signal = evaluateTechnicalSignal({ symbol,
      candles: activeDataset.candles,
      htfCandles,
      strategy,
      timeframe,
      provider: activeDataset.provider,
      providerName: activeDataset.providerName,
      isDemo: activeDataset.isDemo,
      isStale: activeDataset.isStale || htfUnavailable,
    });

    return NextResponse.json({ signal }, { status: 200 });
  } catch (err) {
    if(err instanceof FeedError) return NextResponse.json({error:err.status,liveState:err.status},{status:err.status==='RATE_LIMITED'?429:503,headers:{'Retry-After':'60'}});
    return NextResponse.json(
      {
        error: 'DATA UNAVAILABLE',
        message: err instanceof Error ? err.message : 'Signal evaluation failed.',
      },
      { status: 503 }
    );
  }
}
