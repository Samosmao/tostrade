import type { OHLCVCandle } from '@/types/market';

/**
 * Trend score engine for gold on M15. Four conditions are counted on each closed candle (EMA20 against EMA50,
 * RSI above/below 50, MACD histogram above/below zero, close against the 20-candle average) and the H1 trend
 * adds or takes one point. A score of +3/-3 starts a candidate; H1 trend must confirm before entry (a 60-day
 * replay found H4 too slow to be worth the lost trades it cost — see balancedConfirmation); the live spread must
 * be tight (spreadAllows); a signal is skipped for a few candles after the same direction last stopped out
 * (cooldownBlocks), so one whipsaw does not repeat on the next bar.
 * Stop 1.5 x ATR(14); TP1 1.5R; TP2 3R. Deterministic: the same candles always give the same answer.
 */
export const SCORE = { id: 'score-engine', name: 'Trend score · Balanced', minScore: 3, slAtr: 1.5, tp1R: 1.5, tp2R: 3, tp3R: 4.5, warmup: 60 } as const;

export type Trend = 'up' | 'down' | 'flat';
export type Side = 'BUY' | 'SELL' | 'WAIT';
export interface ScoreRead { side: Side; score: number; bull: number; bear: number; htf: Trend }
export interface ScoreSetup { direction: 'BUY' | 'SELL'; stamp: number; streakStamp: number; close: number; risk: number; score: number; confidence: number }

function ema(values: number[], period: number): number[] {
  const k = 2 / (period + 1);
  const out = new Array<number>(values.length);
  let e = values[0] ?? 0;
  for (let i = 0; i < values.length; i++) { e = i === 0 ? values[0] : values[i] * k + e * (1 - k); out[i] = e; }
  return out;
}

/** Wilder's RSI. */
function rsi(closes: number[], period = 14): number[] {
  const out = new Array<number>(closes.length);
  out[0] = 50;
  let gain = 0, loss = 0;
  for (let i = 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    const up = Math.max(d, 0), dn = Math.max(-d, 0);
    if (i <= period) { gain += up / period; loss += dn / period; } else { gain = (gain * (period - 1) + up) / period; loss = (loss * (period - 1) + dn) / period; }
    out[i] = loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

/** Wilder's ATR. */
function atr(c: readonly OHLCVCandle[], period = 14): number[] {
  const out = new Array<number>(c.length);
  let a = 0;
  for (let i = 0; i < c.length; i++) {
    const tr = i === 0 ? c[0].high - c[0].low : Math.max(c[i].high - c[i].low, Math.abs(c[i].high - c[i - 1].close), Math.abs(c[i].low - c[i - 1].close));
    a = i < period ? (a * i + tr) / (i + 1) : (a * (period - 1) + tr) / period;
    out[i] = a;
  }
  return out;
}

function average(closes: number[], period = 20): number[] {
  const out = new Array<number>(closes.length);
  let sum = 0;
  for (let i = 0; i < closes.length; i++) { sum += closes[i]; if (i >= period) sum -= closes[i - period]; out[i] = sum / Math.min(i + 1, period); }
  return out;
}

interface Ind { ema20: number[]; ema50: number[]; rsi: number[]; atr: number[]; mid: number[]; hist: number[] }
function indicators(c: readonly OHLCVCandle[]): Ind {
  const closes = c.map((x) => x.close);
  const fast = ema(closes, 12), slow = ema(closes, 26);
  const line = closes.map((_, i) => fast[i] - slow[i]);
  const signal = ema(line, 9);
  return { ema20: ema(closes, 20), ema50: ema(closes, 50), rsi: rsi(closes, 14), atr: atr(c, 14), mid: average(closes, 20), hist: line.map((v, i) => v - signal[i]) };
}

function counts(ind: Ind, c: readonly OHLCVCandle[], k: number): { bull: number; bear: number } {
  const r = ind.rsi[k], h = ind.hist[k], close = c[k].close;
  const n = (a: boolean[]) => a.filter(Boolean).length;
  // RSI and MACD are read as plain direction (above/below 50, above/below zero), not "still accelerating" or
  // "not yet overbought/oversold". The earlier bands (52-72 bull, 28-48 bear, histogram rising tick-to-tick)
  // threw away real trend conditions once a move got strong or mature (RSI pins near 100 in a clean run, the
  // histogram flattens after the initial thrust), which under-counted genuine trends on both the M15 score and
  // every H1/H4/M5 confirmation read built on this same function.
  return {
    bull: n([ind.ema20[k] > ind.ema50[k], r > 50, h > 0, close > ind.mid[k]]),
    bear: n([ind.ema20[k] < ind.ema50[k], r < 50, h < 0, close < ind.mid[k]]),
  };
}

function trendAt(ind: Ind, c: readonly OHLCVCandle[], k: number): Trend {
  if (k < 1) return 'flat';
  const x = counts(ind, c, k);
  return x.bull >= 3 ? 'up' : x.bear >= 3 ? 'down' : 'flat';
}

const confidenceOf = (score: number, rsiValue: number) => Math.min(93, 45 + Math.abs(score) * 8 + Math.round(Math.abs(rsiValue - 50) / 3));

export interface BalancedConfirmation {
  allowed: boolean;
  h1: Trend;
  reason: string;
}

/** Read only candles that had closed by the M15 decision time; never use a forming candle. */
function trendAtTime(candles: readonly OHLCVCandle[], closeTime: number, seconds: number, minimum: number): Trend {
  let k = candles.length - 1;
  while (k >= 0 && candles[k].time + seconds > closeTime) k--;
  if (k < SCORE.warmup) return 'flat';
  const ind = indicators(candles);
  const x = counts(ind, candles, k);
  if (x.bull >= minimum && x.bull > x.bear) return 'up';
  if (x.bear >= minimum && x.bear > x.bull) return 'down';
  return 'flat';
}

/**
 * Gold filter: H1 must agree with the M15 side. A 60-day replay on real Binance XAUUSDT candles compared this
 * against also requiring H4 and M5 to agree (score-balanced.net.test.ts documents the method): H4 moves so much
 * slower than M15 that by the time it turned to confirm a move, the move was usually most of the way spent —
 * entries taken while waiting for H4 lost money overall (-$30 over 57 trades) while entries taken on the flip,
 * before H4 caught up, made money (+$54 over 43 trades). Stacking H4 and M5 on top of H1 also cut the trade count
 * by more than half for a worse profit factor (1.03 vs 1.30) and a bigger drawdown. H1 alone keeps the real edge.
 */
export function balancedConfirmation(
  h1: readonly OHLCVCandle[],
  direction: 'BUY' | 'SELL',
  decisionTime: number,
): BalancedConfirmation {
  const h1Trend = trendAtTime(h1, decisionTime, 3600, 3);
  const expected: Trend = direction === 'BUY' ? 'up' : 'down';
  const reason = h1Trend !== expected ? `H1 ${h1Trend} does not confirm ${direction}` : '';
  return { allowed: h1Trend === expected, h1: h1Trend, reason };
}

/** Spread guard: how wide the live bid/ask may be, as a share of ATR(14), before an entry is refused as a bad fill. */
export const SPREAD_ATR_MAX = 0.12;

/** True when the live quote is sane and the spread is tight enough to enter at. `atrValue` is the same ATR used for the stop. */
export function spreadAllows(bid: number, ask: number, atrValue: number): boolean {
  if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask < bid) return false;
  if (!(atrValue > 0)) return false;
  return ask - bid <= atrValue * SPREAD_ATR_MAX;
}

/** How many M15 candles a stopped-out signal keeps its own direction off the table, so one whipsaw does not repeat immediately. */
export const COOLDOWN_BARS = 2;

/** True when the previous signal on this symbol/timeframe stopped out, was the same direction, and the cooldown window has not passed. */
export function cooldownBlocks(
  direction: 'BUY' | 'SELL',
  last: { direction: string; status: string; closedAt: Date | null } | null,
  nowSeconds: number,
  barSeconds: number,
  bars: number = COOLDOWN_BARS,
): boolean {
  if (!last || !last.closedAt || last.status !== 'SL' || last.direction !== direction) return false;
  const elapsed = nowSeconds - Math.floor(last.closedAt.getTime() / 1000);
  return elapsed < bars * barSeconds;
}

/**
 * What the engine reads on the newest closed M15 candle and on the one before it. `m15` and `h1` hold closed
 * candles only, oldest first. The H1 trend is taken from the last H1 candle that had closed when the M15 candle closed.
 *
 * A setup is returned on every candle where the side is not WAIT, not only the candle where the side first
 * flips. H1 confirmation (balancedConfirmation) can take a candle or two to catch up to a fresh M15 side,
 * and limiting the setup to the single flip candle meant that normal lag silently lost the whole move: once that
 * one candle passed, nothing fired even after confirmation lined up, until the side flipped again. `streakStamp`
 * is the close time of the first candle of the current unbroken run of this side; the caller uses it to check
 * whether a signal has already been taken for this run (so one run still gets at most one shot, just not only
 * on its first candle).
 */
export function scoreNow(m15: readonly OHLCVCandle[], h1: readonly OHLCVCandle[], m15Seconds = 900, h1Seconds = 3600): { read: ScoreRead | null; prev: ScoreRead | null; setup: ScoreSetup | null } {
  const k = m15.length - 1;
  if (k < SCORE.warmup + 1) return { read: null, prev: null, setup: null };
  const ind = indicators(m15);
  const hInd = h1.length > 1 ? indicators(h1) : null;
  const htfAt = (closeTime: number): Trend => {
    if (!hInd) return 'flat';
    let j = h1.length - 1;
    while (j >= 0 && h1[j].time + h1Seconds > closeTime) j--;
    return j >= SCORE.warmup ? trendAt(hInd, h1, j) : 'flat';
  };
  const readAt = (i: number): ScoreRead => {
    const x = counts(ind, m15, i);
    const htf = htfAt(m15[i].time + m15Seconds);
    const score = x.bull - x.bear + (htf === 'up' ? 1 : htf === 'down' ? -1 : 0);
    return { side: score >= SCORE.minScore ? 'BUY' : score <= -SCORE.minScore ? 'SELL' : 'WAIT', score, bull: x.bull, bear: x.bear, htf };
  };
  const read = readAt(k), prev = readAt(k - 1);
  let streakStart = k;
  while (streakStart - 1 >= SCORE.warmup && readAt(streakStart - 1).side === read.side) streakStart--;
  const setup: ScoreSetup | null = read.side !== 'WAIT'
    ? {
        direction: read.side as 'BUY' | 'SELL',
        stamp: m15[k].time + m15Seconds,
        streakStamp: m15[streakStart].time + m15Seconds,
        close: m15[k].close,
        risk: SCORE.slAtr * ind.atr[k],
        score: read.score,
        confidence: confidenceOf(read.score, ind.rsi[k]),
      }
    : null;
  return { read, prev, setup };
}

/** Stop and targets from the price actually entered. */
export function scoreLevels(direction: 'BUY' | 'SELL', entry: number, risk: number): { stopLoss: number; tp1: number; tp2: number; tp3: number } {
  const d = direction === 'BUY' ? 1 : -1;
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return { stopLoss: r2(entry - d * risk), tp1: r2(entry + d * SCORE.tp1R * risk), tp2: r2(entry + d * SCORE.tp2R * risk), tp3: r2(entry + d * SCORE.tp3R * risk) };
}
