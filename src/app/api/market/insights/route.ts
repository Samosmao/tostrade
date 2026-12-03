import { MarketSymbolSchema } from '@/lib/market/twelveDataLive';
import { NextRequest, NextResponse } from 'next/server';
import { computeAllIndicators } from '@/lib/indicators/engine';
import { defaultProviderManager } from '@/lib/market/providerManager';
import { checkRateLimit, getClientIp } from '@/lib/security/rateLimit';
import { Timeframe } from '@/types/market';

const MATRIX_TIMEFRAMES: Timeframe[] = ['M5', 'M15', 'M30', 'H1', 'H4', 'D1'];

export interface TimeframeMatrixRow {
  timeframe: Timeframe;
  close: number;
  trendBias: string;
  emaAlignment: string;
  rsi14: number | null;
  macdHistogram: number | null;
  adx14: number | null;
  atr14: number | null;
  volatilityRegime: string;
  structureTrend: string;
  supertrendDirection: 1 | -1 | null;
  nearestSupport: number | null;
  nearestResistance: number | null;
}

export async function GET(req: NextRequest) {
  const ip = getClientIp(req);
  const rl = checkRateLimit(ip, 'MARKET_DATA');
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Rate limit exceeded.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } }
    );
  }

  const { searchParams } = new URL(req.url);
  const parsedSymbol=MarketSymbolSchema.safeParse(searchParams.get('symbol')??undefined);
  if(!parsedSymbol.success)return NextResponse.json({error:'Invalid symbol'},{status:400});
  const symbol=parsedSymbol.data;
  const allowDemoFallback = searchParams.get('allowDemoFallback') !== 'false';

  try {
    const matrix: TimeframeMatrixRow[] = [];
    let primaryProviderName = 'Twelve Data';
    let isDemo = false;

    for (const tf of MATRIX_TIMEFRAMES) {
      const ds = await defaultProviderManager.getMarketDataset({ symbol,
        timeframe: tf,
        limit: 210,
        allowDemoFallback,
      });
      primaryProviderName = ds.providerName;
      isDemo = ds.isDemo;

      if(ds.isStale) throw new Error(ds.liveState ?? 'STALE_DATA');
      const ind = computeAllIndicators(ds.candles.filter(b=>b.isConfirmed),{priceUnit:symbol==='XAU/USD'?.01:10 ** -(ds.digits??5)});
      const s = ind.summary;

      matrix.push({
        timeframe: tf,
        close: s.lastClose,
        trendBias: s.trendBias,
        emaAlignment: s.emaAlignment,
        rsi14: s.rsi14,
        macdHistogram: s.macd?.histogram ?? null,
        adx14: s.adx14?.adx ?? null,
        atr14: s.atr14,
        volatilityRegime: s.volatilityRegime,
        structureTrend: s.marketStructureTrend,
        supertrendDirection: s.supertrend?.direction ?? null,
        nearestSupport: s.nearestSupport,
        nearestResistance: s.nearestResistance,
      });
    }

    const bullishCount = matrix.filter(
      (r) => r.trendBias === 'BULLISH' || r.trendBias === 'STRONG_BULLISH'
    ).length;
    const bearishCount = matrix.filter(
      (r) => r.trendBias === 'BEARISH' || r.trendBias === 'STRONG_BEARISH'
    ).length;

    return NextResponse.json(
      {
        symbol,
        providerName: primaryProviderName,
        isDemo,
        updatedAt: Date.now(),
        matrix,
        confluenceSummary: {
          bullishTimeframes: bullishCount,
          bearishTimeframes: bearishCount,
          neutralTimeframes: matrix.length - bullishCount - bearishCount,
          dominantBias:
            bullishCount > bearishCount
              ? 'BULLISH_CONFLUENCE'
              : bearishCount > bullishCount
                ? 'BEARISH_CONFLUENCE'
                : 'MIXED_TRANSITION',
        },
        providerHealth: defaultProviderManager.getHealthStatuses(),
      },
      { status: 200 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error: 'DATA UNAVAILABLE',
        message: err instanceof Error ? err.message : 'Unable to compute market insights.',
      },
      { status: 503 }
    );
  }
}
