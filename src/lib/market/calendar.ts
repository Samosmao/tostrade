import { MarketStatus, OHLCVCandle, TIMEFRAME_METADATA, Timeframe } from '@/types/market';
import { DESK_SYMBOLS, type DeskSymbol } from './symbols';

/**
 * Evaluates XAU/USD (Spot Gold) global OTC bullion / forex market schedule in UTC.
 * Spot Gold trades Sunday 22:00 UTC through Friday 21:00 UTC, with a daily
 * 60-minute settlement maintenance break from 21:00 to 22:00 UTC.
 */
export function getXauusdMarketStatus(nowDate: Date = new Date()): MarketStatus {
  const day = nowDate.getUTCDay(); // 0 = Sun, 1 = Mon, ..., 5 = Fri, 6 = Sat
  const hour = nowDate.getUTCHours();
  const minute = nowDate.getUTCMinutes();
  const minuteOfDay = hour * 60 + minute;

  const serverTimeUtc = nowDate.toISOString();

  // Friday after 21:00 UTC -> Closed for weekend
  if (day === 5 && hour >= 21) {
    return {
      isOpen: false,
      sessionName: 'Weekend Closed',
      nextEventLabel: 'Opens Sunday 22:00 UTC (Sydney Session)',
      serverTimeUtc,
      reason: 'Global bullion market closed for weekend settlement.',
    };
  }

  // All day Saturday -> Closed for weekend
  if (day === 6) {
    return {
      isOpen: false,
      sessionName: 'Weekend Closed',
      nextEventLabel: 'Opens Sunday 22:00 UTC (Sydney Session)',
      serverTimeUtc,
      reason: 'Global bullion market closed for weekend.',
    };
  }

  // Sunday before 22:00 UTC -> Closed for weekend
  if (day === 0 && hour < 22) {
    return {
      isOpen: false,
      sessionName: 'Weekend Closed',
      nextEventLabel: 'Opens Today at 22:00 UTC',
      serverTimeUtc,
      reason: 'Awaiting Sunday 22:00 UTC bullion market open.',
    };
  }

  // Owner's choice: only the weekend counts as closed. The feed trades through the 21:00-22:00 UTC
  // settlement hour (thinly), so the desk stays live then; brokers may still pause for that hour.

  // Market is Open — determine active session
  if (minuteOfDay >= 12 * 60 && minuteOfDay < 16 * 60) {
    return {
      isOpen: true,
      sessionName: 'London/New York Overlap',
      nextEventLabel: 'Peak Liquidity Window (12:00–16:00 UTC)',
      serverTimeUtc,
    };
  }

  if (minuteOfDay >= 7 * 60 && minuteOfDay < 12 * 60) {
    return {
      isOpen: true,
      sessionName: 'London',
      nextEventLabel: 'NY Overlap starts at 12:00 UTC',
      serverTimeUtc,
    };
  }

  if (minuteOfDay >= 16 * 60 && minuteOfDay < 21 * 60) {
    return {
      isOpen: true,
      sessionName: 'New York',
      nextEventLabel: 'Daily close at 21:00 UTC',
      serverTimeUtc,
    };
  }

  return {
    isOpen: true,
    sessionName: 'Sydney/Tokyo',
    nextEventLabel: 'London session opens at 07:00 UTC',
    serverTimeUtc,
  };
}

/** Market hours per desk symbol: bitcoin trades every day, gold follows the spot calendar above. */
export function getMarketStatus(symbol: DeskSymbol, nowDate: Date = new Date()): MarketStatus {
  if (!DESK_SYMBOLS[symbol].alwaysOpen) return getXauusdMarketStatus(nowDate);
  return { isOpen: true, sessionName: 'Open 24/7', nextEventLabel: 'Crypto trades every day, weekends included', serverTimeUtc: nowDate.toISOString() };
}

/**
 * Marks whether each candle in a sorted series is fully closed ("confirmed")
 * relative to the current UTC timestamp.
 * Technical signal evaluation MUST use confirmed candles to avoid intrabar repainting.
 */
export function markConfirmedCandles(
  candles: OHLCVCandle[],
  timeframe: Timeframe,
  nowUtcSeconds: number = Math.floor(Date.now() / 1000)
): OHLCVCandle[] {
  const intervalSeconds = TIMEFRAME_METADATA[timeframe].seconds;
  return candles.map((candle, idx) => {
    const isLast = idx === candles.length - 1;
    const candleCloseTime = candle.time + intervalSeconds;
    const isConfirmed = !isLast || nowUtcSeconds >= candleCloseTime;
    return {
      ...candle,
      isConfirmed,
    };
  });
}

/**
 * Returns only confirmed (closed) candles for deterministic signal evaluation,
 * falling back to all candles if fewer than 30 confirmed candles exist.
 */
export function getConfirmedCandlesForAnalysis(candles: OHLCVCandle[]): OHLCVCandle[] {
  if (candles.length <= 1) return candles;
  const last = candles[candles.length - 1];
  if (last && !last.isConfirmed && candles.length > 35) {
    return candles.slice(0, candles.length - 1);
  }
  return candles;
}

/**
 * Evaluates whether the latest candle timestamp is fresh, delayed, or stale.
 */
export function evaluateDataFreshness(
  latestCandleTimeSec: number,
  timeframe: Timeframe,
  nowUtcSeconds: number = Math.floor(Date.now() / 1000)
): {
  freshnessStatus: 'FRESH' | 'DELAYED' | 'STALE' | 'MARKET_CLOSED';
  isStale: boolean;
  ageSeconds: number;
} {
  const marketStatus = getXauusdMarketStatus(new Date(nowUtcSeconds * 1000));
  const ageSeconds = Math.max(0, nowUtcSeconds - latestCandleTimeSec);
  const meta = TIMEFRAME_METADATA[timeframe];

  if (!marketStatus.isOpen) {
    return {
      freshnessStatus: 'MARKET_CLOSED',
      isStale: false,
      ageSeconds,
    };
  }

  if (ageSeconds <= meta.seconds * 1.5) {
    return {
      freshnessStatus: 'FRESH',
      isStale: false,
      ageSeconds,
    };
  }

  if (ageSeconds <= meta.staleThresholdSeconds) {
    return {
      freshnessStatus: 'DELAYED',
      isStale: false,
      ageSeconds,
    };
  }

  return {
    freshnessStatus: 'STALE',
    isStale: true,
    ageSeconds,
  };
}
