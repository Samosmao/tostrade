import {
  MarketQuote,
  MarketStatus,
  OHLCVCandle,
  OHLCVCandleSchema,
  ProviderId,
  TIMEFRAME_METADATA,
  Timeframe,
} from '@/types/market';
import { evaluateDataFreshness, getXauusdMarketStatus, markConfirmedCandles } from '../calendar';

export interface MarketDataProvider {
  readonly id: ProviderId;
  readonly name: string;
  readonly priority: number;
  readonly isDemo: boolean;

  isConfigured(): boolean;
  isConfiguredAsync?(): Promise<boolean>;
  validateSymbolAndTimeframe(symbol: string, timeframe: Timeframe): boolean;
  getCandles(timeframe: Timeframe, limit?: number): Promise<{
    candles: OHLCVCandle[];
    rateLimitRemaining?: number | null;
  }>;
  getLatestQuote(timeframe?: Timeframe): Promise<MarketQuote>;
  getMarketStatus(): MarketStatus;
}

export function roundGoldPrice(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Parses a datetime string (e.g. Twelve Data "2026-11-06 14:30:00" or ISO string)
 * into UTC Unix seconds.
 */
export function parseUtcTimestampSeconds(raw: string | number): number {
  if (typeof raw === 'number') {
    return raw > 10_000_000_000 ? Math.floor(raw / 1000) : Math.floor(raw);
  }
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    return num > 10_000_000_000 ? Math.floor(num / 1000) : Math.floor(num);
  }
  // If string lacks timezone suffix, treat as UTC
  const isoCandidate =
    trimmed.includes('T') || trimmed.endsWith('Z')
      ? trimmed
      : `${trimmed.replace(' ', 'T')}Z`;
  const ms = Date.parse(isoCandidate);
  if (Number.isNaN(ms)) {
    throw new Error(`Invalid timestamp format: ${raw}`);
  }
  return Math.floor(ms / 1000);
}

/**
 * Validates, repairs minor floating-point high/low rounding discrepancies,
 * deduplicates timestamps, sorts ascending by UTC time, and marks confirmed candles.
 */
export function normalizeAndValidateCandles(
  rawCandles: Array<{
    time: string | number;
    open: string | number;
    high: string | number;
    low: string | number;
    close: string | number;
    volume?: string | number;
  }>,
  timeframe: Timeframe,
  nowUtcSeconds: number = Math.floor(Date.now() / 1000)
): OHLCVCandle[] {
  const byTime = new Map<number, OHLCVCandle>();

  for (const item of rawCandles) {
    try {
      const time = parseUtcTimestampSeconds(item.time);
      const open = roundGoldPrice(Number(item.open));
      const close = roundGoldPrice(Number(item.close));
      const rawHigh = roundGoldPrice(Number(item.high));
      const rawLow = roundGoldPrice(Number(item.low));
      const high = Math.max(rawHigh, open, close);
      const low = Math.min(rawLow, open, close);
      const rawVol = item.volume !== undefined ? Number(item.volume) : 0;
      const volume = Number.isFinite(rawVol) && rawVol >= 0 ? rawVol : 0;

      const parsed = OHLCVCandleSchema.safeParse({
        time,
        open,
        high,
        low,
        close,
        volume,
        isConfirmed: true,
      });

      if (parsed.success) {
        byTime.set(time, parsed.data);
      }
    } catch {
      // Skip malformed individual row
    }
  }

  const sorted = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  return markConfirmedCandles(sorted, timeframe, nowUtcSeconds);
}

/**
 * Derives a normalized MarketQuote from a validated candle array when a separate quote call
 * is combined or synthesized from the same provider's candle series.
 */
export function deriveQuoteFromCandles(
  candles: OHLCVCandle[],
  provider: ProviderId,
  providerName: string,
  isDemo: boolean,
  timeframe: Timeframe,
  nowUtcSeconds: number = Math.floor(Date.now() / 1000)
): MarketQuote {
  if (candles.length === 0) {
    throw new Error('Cannot derive quote from empty candle series');
  }
  const latest = candles[candles.length - 1]!;
  // Find open/previous close roughly 24h back or first available candle
  const lookbackSec = 86400;
  const dayStartCandle =
    candles.find((c) => c.time >= latest.time - lookbackSec) ?? candles[0]!;
  const sessionCandles = candles.filter((c) => c.time >= dayStartCandle.time);

  const sessionHigh = Math.max(...sessionCandles.map((c) => c.high));
  const sessionLow = Math.min(...sessionCandles.map((c) => c.low));
  const previousClose = dayStartCandle.open;
  const change = roundGoldPrice(latest.close - previousClose);
  const changePercent =
    previousClose > 0 ? Math.round((change / previousClose) * 10000) / 100 : 0;

  const freshness = evaluateDataFreshness(latest.time, timeframe, nowUtcSeconds);

  return {
    symbol: 'XAU/USD',
    price: latest.close,
    bid: roundGoldPrice(latest.close - 0.15),
    ask: roundGoldPrice(latest.close + 0.15),
    open: dayStartCandle.open,
    high: sessionHigh,
    low: sessionLow,
    previousClose,
    change,
    changePercent,
    timestamp: latest.time,
    provider,
    providerName,
    isDemo,
    isDelayed: freshness.freshnessStatus === 'DELAYED' || isDemo,
    freshnessStatus: freshness.freshnessStatus,
  };
}

export function getStandardMarketStatus(): MarketStatus {
  return getXauusdMarketStatus();
}
