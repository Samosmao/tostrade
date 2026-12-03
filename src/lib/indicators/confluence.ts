import { z } from 'zod';
import type { OHLCVCandle } from '@/types/market';

export const ConfluenceSettings = z.object({
  enabled: z.boolean().default(true), lines: z.boolean().default(true), diamonds: z.boolean().default(true), zones: z.boolean().default(false), momentum: z.boolean().default(true),
  bodyAtr: z.number().min(.05).max(3).default(.4), sentimentThreshold: z.number().min(20).max(100).default(60), minimumRules: z.number().int().min(1).max(5).default(5),
  stopAtr: z.number().min(.5).max(5).default(1.5), targetR: z.number().min(1).max(5).default(2), sessionHourUtc: z.number().int().min(0).max(23).default(8),
});
export type ConfluenceConfig = z.infer<typeof ConfluenceSettings>;
export const defaultConfluence = ConfluenceSettings.parse({});
export type ConfluencePoint = ReturnType<typeof computeConfluence>[number];

/** A break this long is a market reopening (a weekend or a holiday), not the one-hour daily pause. */
const REOPEN_GAP_SECONDS = 6 * 3600;

/** Each output depends only on bars whose close is at or before its timestamp. UTC session boundaries are explicit. */
export function computeConfluence(bars: readonly OHLCVCandle[], seconds: number, now: number, config = defaultConfluence) {
  const settings = ConfluenceSettings.parse(config);
  let fast = 0, slow = 0, atr = 0, day = -1, dayOpen = 0, high = 0, low = 0;
  let previousHigh: number | null = null, previousLow: number | null = null;
  let session = -1, sessionOpen = 0;
  let dayComplete = false, sessionComplete = false;
  // Markets that close for the weekend (gold) reopen late on Sunday UTC. Without care, that one-hour Sunday stub
  // became Monday's "previous day" and an incomplete session, so two of the five rules could not pass for all of
  // Monday and every reading stayed WAIT. Now the stub belongs to Monday, the reopen counts as the start of the
  // day and of the session, and Friday stays the previous day. Markets that never close (bitcoin) are unchanged.
  let weekendOpen = false;
  return bars.filter(b => b.isConfirmed && b.time + seconds <= now).map((bar, i, closed) => {
    const gap = i ? bar.time - closed[i - 1]!.time : 0;
    const reopen = gap >= REOPEN_GAP_SECONDS;
    const sunday = new Date(bar.time * 1000).getUTCDay() === 0;
    if (reopen) weekendOpen = sunday;
    else if (!sunday) weekendOpen = false;
    const currentDay = Math.floor(bar.time / 86400) + (weekendOpen && sunday ? 1 : 0);
    if (currentDay !== day) {
      previousHigh = dayComplete ? high : previousHigh; previousLow = dayComplete ? low : previousLow;
      if (!dayComplete && !reopen) { previousHigh = null; previousLow = null; }
      dayComplete = bar.time % 86400 === 0 || reopen;
      day = currentDay; dayOpen = bar.open; high = bar.high; low = bar.low;
    }
    high = Math.max(high, bar.high); low = Math.min(low, bar.low);
    const currentSession = Math.floor((bar.time - settings.sessionHourUtc * 3600) / 86400);
    if (currentSession !== session || reopen) { session = currentSession; sessionOpen = bar.open; sessionComplete = (bar.time - settings.sessionHourUtc * 3600) % 86400 === 0 || reopen; }
    const previous = closed[i - 1]?.close ?? bar.open;
    const tr = Math.max(bar.high - bar.low, Math.abs(bar.high - previous), Math.abs(bar.low - previous));
    atr = i ? (atr * 13 + tr) / 14 : tr;
    fast = i ? fast + 2 / 10 * (bar.close - fast) : bar.close;
    slow = i ? slow + 2 / 22 * (bar.close - slow) : bar.close;
    const midpoint = previousHigh === null || previousLow === null ? null : (previousHigh + previousLow) / 2;
    const body = bar.close - bar.open;
    const momentum = Math.abs(body) >= atr * settings.bodyAtr ? Math.sign(body) : 0;
    const factors = [Math.sign(bar.close - fast), Math.sign(fast - slow), Math.sign(bar.close - dayOpen), Math.sign(bar.close - previous), Math.sign(body)];
    const sentiment = factors.reduce((sum, factor) => sum + factor * 20, 0);
    const side = sentiment > 0 ? 1 : -1;
    const rules = [
      { name: 'Daily and session opening bias', passed: dayComplete && sessionComplete && side * (bar.close - dayOpen) > 0 && side * (bar.close - sessionOpen) > 0 },
      { name: 'Body / ATR momentum', passed: momentum === side },
      { name: 'Prior observed trading-day midpoint', passed: midpoint !== null && side * (bar.close - midpoint) > 0 },
      { name: 'Five-factor sentiment', passed: Math.abs(sentiment) >= settings.sentimentThreshold },
      { name: 'EMA 9 / 21 trend alignment', passed: side * (fast - slow) > 0 && side * (bar.close - fast) > 0 },
    ];
    const regime = tr > atr * 2 ? 'volatile' : Math.abs(fast - slow) < atr * .2 ? 'ranging' : fast > slow ? 'bullish' : 'bearish';
    const confirmed = i >= 30 && atr > 0 && rules.filter(r => r.passed).length >= settings.minimumRules;
    const action = confirmed ? side > 0 ? 'BUY' : 'SELL' : 'WAIT';
    const risk = atr * settings.stopAtr;
    return { time: bar.time, closeTime: bar.time + seconds, dayOpen: dayComplete ? dayOpen : null, sessionOpen: sessionComplete ? sessionOpen : null, previousHigh, previousLow, midpoint, momentum, sentiment, regime, rules, action, atr,
      entry: confirmed ? bar.close : null, stop: confirmed ? bar.close - side * risk : null,
      target1: confirmed ? bar.close + side * risk : null, target2: confirmed ? bar.close + side * risk * settings.targetR : null };
  });
}
