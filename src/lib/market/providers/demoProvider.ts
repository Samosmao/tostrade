import { getServerEnv } from '@/lib/env';
import {
  MarketQuote,
  MarketStatus,
  OHLCVCandle,
  TIMEFRAME_METADATA,
  TIMEFRAMES,
  Timeframe,
} from '@/types/market';
import {
  MarketDataProvider,
  deriveQuoteFromCandles,
  getStandardMarketStatus,
} from './base';
import { markConfirmedCandles as markCandles } from '../calendar';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Deterministic pseudo-random generator seeded by an integer timestamp.
 */
function seededRandom(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Generates a realistic, deterministic XAU/USD OHLCV candle dataset for Demo / Offline mode.
 * Clearly flagged with `isDemo: true` so it is never mistaken for live executable pricing.
 */
export function generateDeterministicDemoCandles(
  timeframe: Timeframe,
  count = 250,
  anchorNowSeconds: number = Math.floor(Date.now() / 1000)
): OHLCVCandle[] {
  const stepSeconds = TIMEFRAME_METADATA[timeframe].seconds;
  const alignedLatestOpen = Math.floor(anchorNowSeconds / stepSeconds) * stepSeconds;
  const startOpenTime = alignedLatestOpen - (count - 1) * stepSeconds;

  const basePrice = 2720.0;
  const volatilityScale = Math.sqrt(stepSeconds / 300) * 1.85;
  const candles: OHLCVCandle[] = [];

  let prevClose = basePrice;

  for (let i = 0; i < count; i++) {
    const t = startOpenTime + i * stepSeconds;
    // Multi-wave deterministic cycle + gentle upward drift + final bullish impulse
    const waveSlow = Math.sin(i / 28) * 18.5;
    const waveMed = Math.cos(i / 11) * 7.2;
    const waveFast = Math.sin(i / 4.5) * 3.1;
    const trendDrift = (i / count) * 26.0;
    // Create a clean institutional pullback + bullish continuation near the end of series
    const endPhase = i > count - 35 ? Math.sin(((i - (count - 35)) / 35) * Math.PI * 1.35) * 9.5 : 0;

    const targetPrice = basePrice + waveSlow + waveMed + waveFast + trendDrift + endPhase;
    const noise = (seededRandom(t) - 0.48) * volatilityScale * 1.4;

    const open = i === 0 ? round2(basePrice) : prevClose;
    const close = round2(open + (targetPrice - open) * 0.42 + noise);

    const wickUp = Math.abs(seededRandom(t + 17) * volatilityScale * 1.35) + 0.35;
    const wickDown = Math.abs(seededRandom(t + 31) * volatilityScale * 1.35) + 0.35;

    const high = round2(Math.max(open, close) + wickUp);
    const low = round2(Math.min(open, close) - wickDown);
    const volume = Math.round(450 + seededRandom(t + 53) * 1850 * Math.sqrt(stepSeconds / 60));

    candles.push({
      time: t,
      open,
      high,
      low,
      close,
      volume,
      isConfirmed: i < count - 1,
    });

    prevClose = close;
  }

  return markCandles(candles, timeframe, anchorNowSeconds);
}

export class DemoMarketProvider implements MarketDataProvider {
  public readonly id = 'demo' as const;
  public readonly name = 'Deterministic Demo Feed (Simulated XAU/USD)';
  public readonly priority = 4;
  public readonly isDemo = true;

  isConfigured(): boolean {
    return getServerEnv().ALLOW_DEMO_FALLBACK;
  }

  validateSymbolAndTimeframe(symbol: string, timeframe: Timeframe): boolean {
    return (symbol === 'XAU/USD' || symbol === 'XAUUSD') && TIMEFRAMES.includes(timeframe);
  }

  async getCandles(
    timeframe: Timeframe,
    limit = 250
  ): Promise<{ candles: OHLCVCandle[]; rateLimitRemaining?: number | null }> {
    const candles = generateDeterministicDemoCandles(timeframe, limit);
    return {
      candles,
      rateLimitRemaining: null,
    };
  }

  async getLatestQuote(timeframe: Timeframe = 'M15'): Promise<MarketQuote> {
    const { candles } = await this.getCandles(timeframe, 120);
    return deriveQuoteFromCandles(candles, this.id, this.name, true, timeframe);
  }

  getMarketStatus(): MarketStatus {
    return getStandardMarketStatus();
  }
}
