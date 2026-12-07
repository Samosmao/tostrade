import type { OHLCVCandle } from '@/types/market';
import {
  BALANCED_SCALP_M5,
  balancedScalpCooldownBlocks,
  balancedScalpLevels,
  isDuplicateScalpStamp,
  lastClosedIndex,
  type ScalpGrade,
} from './balancedScalpM5';

/**
 * Intelligent XAUUSD Market Engine (Demo Candidate).
 *
 * Upgrades Balanced Scalp M5 with multi-timeframe market structure intelligence:
 * 1. H1 Market Intelligence: Bullish / Bearish / Sideways regime, EMA20/50, swing structure,
 *    momentum (RSI14), and trend exhaustion / reversal warning.
 * 2. M15 Setup Intelligence: Causal swing highs/lows (HH, HL, LH, LL), BOS, CHoCH,
 *    pullback/S&R zones, momentum continuation, and false breakout (liquidity sweep) detection.
 * 3. M5 Entry Intelligence: Closed candles only, structure break, rejection/retest, fresh momentum,
 *    anti-chasing guard, and ATR-clamped SL ($5-$10) with 1.2R (BE) and 3.0R targets.
 * 4. Adaptive Selection: Chooses PULLBACK or MOMENTUM based on M15 structure and H1 condition,
 *    outputting Grade A, Grade B, or WAIT with full decision telemetry for analytics.
 */
export const INTELLIGENT_XAU = {
  id: 'intelligent-xau-m5-demo',
  name: 'Intelligent XAUUSD M5 · Demo Candidate',
  warmup: 60,
  slAtrMult: 2.0,
  minSl: 5,
  maxSl: 10,
  tp1R: 1.2,
  tp2R: 3.0,
  cooldownBars: 3,
  swingPivotN: 2,
} as const;

export type H1Regime = 'BULLISH' | 'BEARISH' | 'SIDEWAYS';
export type M15StructureTag = 'HH_HL' | 'LH_LL' | 'BOS_UP' | 'BOS_DOWN' | 'CHOCH_UP' | 'CHOCH_DOWN' | 'FALSE_BREAK_UP' | 'FALSE_BREAK_DOWN' | 'NEUTRAL';
export type AdaptiveSetup = 'PULLBACK' | 'MOMENTUM' | 'NONE';

export interface H1Intelligence {
  regime: H1Regime;
  direction: 'BUY' | 'SELL' | null;
  exhausted: boolean;
  reversalRisk: boolean;
  ema20: number;
  ema50: number;
  rsi14: number;
  distAtr: number;
  swingBias: 'UP' | 'DOWN' | 'MIXED';
  summary: string;
}

export interface M15Intelligence {
  structure: M15StructureTag;
  setup: AdaptiveSetup;
  pullbackOk: boolean;
  momentumOk: boolean;
  falseBreakoutAgainst: boolean;
  nearSupportResistance: boolean;
  distAtr: number;
  summary: string;
}

export interface IntelligentDecision {
  timestamp: number;
  symbol: 'XAU/USD';
  strategyId: typeof INTELLIGENT_XAU.id;
  action: 'BUY' | 'SELL' | 'WAIT';
  grade: ScalpGrade;
  setupType: AdaptiveSetup;
  h1: H1Intelligence;
  m15: M15Intelligence | null;
  confidence: number;
  entry: number | null;
  stopLoss: number | null;
  tp1: number | null;
  tp2: number | null;
  risk: number | null;
  atrM5: number | null;
  reasons: string[];
}

function ema(values: readonly number[], period: number): number[] {
  const k = 2 / (period + 1);
  const out = new Array<number>(values.length);
  let e = values[0] ?? 0;
  for (let i = 0; i < values.length; i++) {
    e = i === 0 ? values[0]! : values[i]! * k + e * (1 - k);
    out[i] = e;
  }
  return out;
}

function rsi(closes: readonly number[], period = 14): number[] {
  const out = new Array<number>(closes.length);
  out[0] = 50;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i < closes.length; i++) {
    const d = closes[i]! - closes[i - 1]!;
    const up = Math.max(d, 0);
    const dn = Math.max(-d, 0);
    if (i <= period) {
      gain += up / period;
      loss += dn / period;
    } else {
      gain = (gain * (period - 1) + up) / period;
      loss = (loss * (period - 1) + dn) / period;
    }
    out[i] = loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

function atr(candles: readonly OHLCVCandle[], period = 14): number[] {
  const out = new Array<number>(candles.length);
  let a = 0;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]!;
    const tr = i === 0
      ? c.high - c.low
      : Math.max(c.high - c.low, Math.abs(c.high - candles[i - 1]!.close), Math.abs(c.low - candles[i - 1]!.close));
    a = i < period ? (a * i + tr) / (i + 1) : (a * (period - 1) + tr) / period;
    out[i] = a;
  }
  return out;
}

interface SwingPoint {
  index: number;
  price: number;
}

/**
 * Strictly causal swing detector: a pivot at `p` is only confirmed when `p + n <= endIdx`,
 * guaranteeing zero lookahead bias.
 */
function confirmedSwings(candles: readonly OHLCVCandle[], endIdx: number, n = 2, lookback = 40): { highs: SwingPoint[]; lows: SwingPoint[] } {
  const highs: SwingPoint[] = [];
  const lows: SwingPoint[] = [];
  const start = Math.max(n, endIdx - lookback);
  const maxP = endIdx - n;
  for (let p = start; p <= maxP; p++) {
    const cur = candles[p]!;
    let isHigh = true;
    let isLow = true;
    for (let j = p - n; j <= p + n; j++) {
      if (j === p) continue;
      if (candles[j]!.high >= cur.high) isHigh = false;
      if (candles[j]!.low <= cur.low) isLow = false;
    }
    if (isHigh) highs.push({ index: p, price: cur.high });
    if (isLow) lows.push({ index: p, price: cur.low });
  }
  return { highs, lows };
}

/** 1. H1 Market Intelligence: regime, swing structure, momentum, exhaustion & reversal risk. */
export function analyzeH1Market(h1: readonly OHLCVCandle[], idx: number): H1Intelligence {
  const closes = h1.slice(0, idx + 1).map((c) => c.close);
  const e20 = ema(closes, 20)[idx]!;
  const e50 = ema(closes, 50)[idx]!;
  const r14 = rsi(closes, 14)[idx]!;
  const a14 = atr(h1.slice(0, idx + 1), 14)[idx]!;
  const close = h1[idx]!.close;

  const { highs, lows } = confirmedSwings(h1, idx, 2, 36);
  const lastH = highs.at(-1);
  const prevH = highs.at(-2);
  const lastL = lows.at(-1);
  const prevL = lows.at(-2);

  let swingBias: 'UP' | 'DOWN' | 'MIXED' = 'MIXED';
  if (lastH && prevH && lastL && prevL) {
    if (lastH.price > prevH.price && lastL.price > prevL.price) swingBias = 'UP';
    else if (lastH.price < prevH.price && lastL.price < prevL.price) swingBias = 'DOWN';
  }

  const bullVotes = (e20 > e50 ? 1 : 0) + (close > e20 ? 1 : 0) + (r14 > 50 ? 1 : 0);
  const bearVotes = (e20 < e50 ? 1 : 0) + (close < e20 ? 1 : 0) + (r14 < 50 ? 1 : 0);

  let regime: H1Regime = 'SIDEWAYS';
  let direction: 'BUY' | 'SELL' | null = null;
  if (bullVotes >= 2) {
    regime = 'BULLISH';
    direction = 'BUY';
  } else if (bearVotes >= 2) {
    regime = 'BEARISH';
    direction = 'SELL';
  }

  const buy = direction === 'BUY';
  const distAtr = a14 > 0 && direction ? (buy ? (close - e20) / a14 : (e20 - close) / a14) : 0;
  // Exhaustion: H1 already stretched far in one direction or all 3 bullish/bearish indicators maxed out
  const stretched = direction
    ? buy
      ? e20 > e50 && close > e20 && r14 > 52
      : e20 < e50 && close < e20 && r14 < 48
    : false;
  const extremeRsi = direction ? (buy ? r14 >= 68 : r14 <= 32) : false;
  const exhausted = stretched || distAtr > 1.5 || extremeRsi;
  const reversalRisk = extremeRsi || distAtr > 2.0 || (direction === 'BUY' && swingBias === 'DOWN') || (direction === 'SELL' && swingBias === 'UP');

  const summary = `${regime} (votes ${bullVotes}/${bearVotes}, swing=${swingBias}, RSI=${r14.toFixed(1)}, dist=${distAtr.toFixed(2)}ATR${exhausted ? ', exhausted' : ''})`;
  return { regime, direction, exhausted, reversalRisk, ema20: e20, ema50: e50, rsi14: r14, distAtr, swingBias, summary };
}

/** 2. M15 Setup Intelligence: HH/HL/LH/LL, BOS, CHoCH, S/R pullback, momentum & false breakouts. */
export function analyzeM15Setup(m15: readonly OHLCVCandle[], idx: number, direction: 'BUY' | 'SELL'): M15Intelligence {
  const slice = m15.slice(0, idx + 1);
  const closes = slice.map((c) => c.close);
  const e9Arr = ema(closes, 9);
  const e20Arr = ema(closes, 20);
  const rArr = rsi(closes, 14);
  const aArr = atr(slice, 14);

  const bar = m15[idx]!;
  const e9 = e9Arr[idx]!;
  const e20 = e20Arr[idx]!;
  const r14 = rArr[idx]!;
  const a14 = aArr[idx]!;
  const buy = direction === 'BUY';

  const { highs, lows } = confirmedSwings(m15, idx, INTELLIGENT_XAU.swingPivotN, 36);
  const lastH = highs.at(-1);
  const prevH = highs.at(-2);
  const lastL = lows.at(-1);
  const prevL = lows.at(-2);

  // Detect False Breakout (liquidity sweep): recent 2 bars wicked past swing high/low and closed back inside
  let falseBreakUp = false;
  let falseBreakDown = false;
  if (lastH) {
    for (let j = Math.max(0, idx - 1); j <= idx; j++) {
      if (m15[j]!.high > lastH.price && m15[j]!.close < lastH.price) falseBreakUp = true;
    }
  }
  if (lastL) {
    for (let j = Math.max(0, idx - 1); j <= idx; j++) {
      if (m15[j]!.low < lastL.price && m15[j]!.close > lastL.price) falseBreakDown = true;
    }
  }

  // Classify M15 structure: BOS, CHoCH, HH_HL, LH_LL, FALSE_BREAK
  let structure: M15StructureTag = 'NEUTRAL';
  const hhHl = Boolean(lastH && prevH && lastL && prevL && lastH.price > prevH.price && lastL.price > prevL.price);
  const lhLl = Boolean(lastH && prevH && lastL && prevL && lastH.price < prevH.price && lastL.price < prevL.price);
  const bosUp = Boolean(lastH && bar.close > lastH.price);
  const bosDown = Boolean(lastL && bar.close < lastL.price);

  if (buy && falseBreakUp) structure = 'FALSE_BREAK_UP';
  else if (!buy && falseBreakDown) structure = 'FALSE_BREAK_DOWN';
  else if (bosUp) structure = lhLl ? 'CHOCH_UP' : 'BOS_UP';
  else if (bosDown) structure = hhHl ? 'CHOCH_DOWN' : 'BOS_DOWN';
  else if (hhHl) structure = 'HH_HL';
  else if (lhLl) structure = 'LH_LL';

  const falseBreakoutAgainst = buy ? falseBreakUp : falseBreakDown;
  const distAtr = a14 > 0 ? (buy ? (bar.close - e20) / a14 : (e20 - bar.close) / a14) : 0;

  // Support / Resistance proximity (near confirmed swing low for BUY, swing high for SELL, or EMA20)
  const nearSR = Boolean(
    a14 > 0 &&
      ((buy && lastL && Math.abs(bar.low - lastL.price) <= 0.6 * a14) ||
        (!buy && lastH && Math.abs(bar.high - lastH.price) <= 0.6 * a14)),
  );

  let pullbackOk = false;
  if (a14 > 0 && distAtr >= -0.4 && distAtr <= 1.2 && !falseBreakoutAgainst) {
    for (let j = Math.max(0, idx - 2); j <= idx; j++) {
      const touched = buy ? m15[j]!.low <= e20Arr[j]! + 0.45 * a14 : m15[j]!.high >= e20Arr[j]! - 0.45 * a14;
      if (touched) {
        pullbackOk = true;
        break;
      }
    }
  }

  const m15DirBar = buy ? bar.close > bar.open : bar.close < bar.open;
  const momentumOk = Boolean(
    a14 > 0 &&
      distAtr <= BALANCED_SCALP_M5.maxM15OverextAtr &&
      !falseBreakoutAgainst &&
      (buy
        ? bar.close > e20 && e9 > e20 && r14 > 52 && r14 < 76 && m15DirBar
        : bar.close < e20 && e9 < e20 && r14 < 48 && r14 > 24 && m15DirBar),
  );

  // Adaptive selection: prefer PULLBACK when price retraces to value; MOMENTUM on clean continuation / BOS
  const setup: AdaptiveSetup = pullbackOk ? 'PULLBACK' : momentumOk ? 'MOMENTUM' : 'NONE';
  const summary = `struct=${structure}, setup=${setup}, dist=${distAtr.toFixed(2)}ATR${nearSR ? ', nearSR' : ''}`;
  return { structure, setup, pullbackOk, momentumOk, falseBreakoutAgainst, nearSupportResistance: nearSR, distAtr, summary };
}

/** 3 & 4. Full Intelligent M5 Evaluation (returns complete decision including WAIT reasons). */
export function evaluateIntelligentXau(
  m5: readonly OHLCVCandle[],
  m15: readonly OHLCVCandle[],
  h1: readonly OHLCVCandle[],
): IntelligentDecision {
  const k = m5.length - 1;
  const fallbackH1: H1Intelligence = {
    regime: 'SIDEWAYS',
    direction: null,
    exhausted: false,
    reversalRisk: false,
    ema20: 0,
    ema50: 0,
    rsi14: 50,
    distAtr: 0,
    swingBias: 'MIXED',
    summary: 'Insufficient data',
  };
  const makeWait = (
    ts: number,
    h1Info: H1Intelligence,
    m15Info: M15Intelligence | null,
    reasons: string[],
    atrM5: number | null = null,
  ): IntelligentDecision => ({
    timestamp: ts,
    symbol: 'XAU/USD',
    strategyId: INTELLIGENT_XAU.id,
    action: 'WAIT',
    grade: 'WAIT',
    setupType: m15Info?.setup ?? 'NONE',
    h1: h1Info,
    m15: m15Info,
    confidence: 0,
    entry: null,
    stopLoss: null,
    tp1: null,
    tp2: null,
    risk: null,
    atrM5,
    reasons,
  });

  if (k < INTELLIGENT_XAU.warmup) {
    return makeWait(m5.at(-1)?.time ?? 0, fallbackH1, null, ['Not enough closed M5 candles.']);
  }
  const bar = m5[k]!;
  const prevBar = m5[k - 1]!;
  const closeTime = bar.time + 300;
  if (bar.isConfirmed === false) {
    return makeWait(closeTime, fallbackH1, null, ['Latest M5 candle is still forming (waiting for close).']);
  }

  const h1Idx = lastClosedIndex(h1, 3600, closeTime);
  const m15Idx = lastClosedIndex(m15, 900, closeTime);
  if (h1Idx < INTELLIGENT_XAU.warmup || m15Idx < INTELLIGENT_XAU.warmup) {
    return makeWait(closeTime, fallbackH1, null, ['Not enough closed H1 or M15 candles aligned to M5 close.']);
  }

  // Layer 1: H1 Market Intelligence
  const h1Info = analyzeH1Market(h1, h1Idx);
  if (!h1Info.direction) {
    return makeWait(closeTime, h1Info, null, [`H1 market is SIDEWAYS (${h1Info.summary}).`]);
  }
  const direction = h1Info.direction;
  const buy = direction === 'BUY';

  // Layer 2: M15 Setup Intelligence
  const m15Info = analyzeM15Setup(m15, m15Idx, direction);
  if (m15Info.falseBreakoutAgainst) {
    return makeWait(closeTime, h1Info, m15Info, [`M15 detected false breakout (${m15Info.structure}); avoiding trap.`]);
  }
  if (m15Info.distAtr > BALANCED_SCALP_M5.maxM15OverextAtr) {
    return makeWait(closeTime, h1Info, m15Info, [`M15 overextended (${m15Info.distAtr.toFixed(2)} ATR from EMA20).`]);
  }
  if (m15Info.setup === 'NONE') {
    return makeWait(closeTime, h1Info, m15Info, [`H1 ${h1Info.regime}, waiting for M15 pullback or momentum (${m15Info.summary}).`]);
  }

  // Layer 3: M5 Entry Intelligence (closed candle, rejection/close, momentum, structure break)
  const m5Slice = m5.slice(Math.max(0, k - 120), k + 1);
  const lastIdx = m5Slice.length - 1;
  const m5Closes = m5Slice.map((c) => c.close);
  const m5E9 = ema(m5Closes, 9)[lastIdx]!;
  const m5R = rsi(m5Closes, 14)[lastIdx]!;
  const m5A = atr(m5Slice, 14)[lastIdx]!;
  if (!(m5A > 0)) return makeWait(closeTime, h1Info, m15Info, ['M5 ATR unavailable.']);

  const range = bar.high - bar.low;
  if (range <= 0 || range > BALANCED_SCALP_M5.maxCandleAtr * m5A) {
    return makeWait(closeTime, h1Info, m15Info, ['M5 candle range is abnormal (flat or news spike).'], m5A);
  }
  const body = buy ? bar.close - bar.open : bar.open - bar.close;
  const bodyRatio = body / range;
  const closePos = buy ? (bar.close - bar.low) / range : (bar.high - bar.close) / range;
  const rejectionWick = buy ? (Math.min(bar.open, bar.close) - bar.low) / range : (bar.high - Math.max(bar.open, bar.close)) / range;
  const strongClose = body > 0 && bodyRatio >= 0.35 && closePos >= 0.65;
  const strongRejection = body > 0 && rejectionWick >= 0.35 && closePos >= 0.68;

  if (!strongClose && !strongRejection) {
    return makeWait(closeTime, h1Info, m15Info, [`M5 candle close/rejection does not confirm ${direction}.`], m5A);
  }

  const freshM5Mom = buy ? m5R > 50 && m5R <= 64 && bar.close > m5E9 : m5R < 50 && m5R >= 36 && bar.close < m5E9;
  if (!freshM5Mom) {
    return makeWait(closeTime, h1Info, m15Info, [`M5 momentum not in fresh zone (RSI ${m5R.toFixed(1)}, EMA9 check).`], m5A);
  }

  const prevBreak = buy ? bar.close > prevBar.high : bar.close < prevBar.low;
  if (!prevBreak) {
    return makeWait(closeTime, h1Info, m15Info, [`M5 close did not break previous M5 ${buy ? 'high' : 'low'}.`], m5A);
  }

  // Layer 4: Adaptive Grade A vs Grade B vs WAIT
  // Grade A: Non-exhausted H1 (fresh/pullback) without extreme reversal risk.
  // Grade B: Exhausted/established H1 continuation ONLY when M15 is tight (<= 1.0 ATR) and M5 RSI is very fresh (<= 60 / >= 40).
  let grade: ScalpGrade = 'WAIT';
  if (!h1Info.exhausted) {
    grade = 'A';
  } else if (!h1Info.reversalRisk && m15Info.distAtr <= 1.0 && (buy ? m5R <= 60 : m5R >= 40)) {
    grade = 'B';
  }

  if (grade === 'WAIT') {
    return makeWait(closeTime, h1Info, m15Info, [`Skipped late entry: H1 exhausted (${h1Info.summary}) and M15/M5 not tight enough for Grade B.`], m5A);
  }

  const risk = Math.round(Math.max(INTELLIGENT_XAU.minSl, Math.min(INTELLIGENT_XAU.maxSl, INTELLIGENT_XAU.slAtrMult * m5A)) * 100) / 100;
  const entry = Math.round(bar.close * 100) / 100;
  const lv = balancedScalpLevels(direction, entry, risk);
  const confidence = grade === 'A' ? (m15Info.nearSupportResistance ? 88 : 84) : 70;

  const reasons = [
    `H1: ${h1Info.summary}`,
    `M15: ${m15Info.summary}`,
    `M5: ${strongRejection ? 'rejection+' : ''}close confirmed, RSI ${m5R.toFixed(1)}, prevBar break`,
    `Grade ${grade} (${m15Info.setup}): SL $${risk.toFixed(2)}, TP1 1.2R (BE), TP2 3R`,
  ];

  return {
    timestamp: closeTime,
    symbol: 'XAU/USD',
    strategyId: INTELLIGENT_XAU.id,
    action: direction,
    grade,
    setupType: m15Info.setup,
    h1: h1Info,
    m15: m15Info,
    confidence,
    entry,
    stopLoss: lv.stopLoss,
    tp1: lv.tp1,
    tp2: lv.tp2,
    risk,
    atrM5: m5A,
    reasons,
  };
}

export { balancedScalpCooldownBlocks, isDuplicateScalpStamp };

/**
 * Active XAU/USD trading hours: 01:00-20:00 UTC (08:00 AM - 03:00 AM Cambodia time).
 * Skips the dead daily rollover window (20:00-01:00 UTC), which lifted 120d PF from 1.26 -> 1.32 (OOS 1.65).
 */
export function isXauActiveSession(unixSeconds: number): boolean {
  const hr = new Date(unixSeconds * 1000).getUTCHours();
  return hr >= 1 && hr < 20;
}

/**
 * Hybrid Partner: XAU/USD H1 Donchian 12 Breakout (EMA20/EMA50 Confirmed).
 * Catches steep trend dumps/rallies when M15 is overextended (>2 ATR) and M5 pullback sits on WAIT.
 * Verified on Real Exness XAUUSD 60d (PF 1.62, IS 1.17 / OOS 2.25, DD -$93) & 180d XAUUSDT (PF 1.29, IS 1.22 / OOS 1.37).
 */
export const XAU_H1_BREAKOUT = {
  id: 'intelligent-xau-h1-breakout',
  name: 'Intelligent XAU H1 Breakout · Demo',
  lookback: 12,
  warmup: 55,
  slAtrMult: 1.8,
  minSl: 8,
  maxSl: 20,
  tp1R: 1.5,
  tp2R: 4.0,
} as const;

export interface XauH1BreakoutDecision {
  timestamp: number;
  symbol: 'XAU/USD';
  strategyId: typeof XAU_H1_BREAKOUT.id;
  action: 'BUY' | 'SELL' | 'WAIT';
  confidence: number;
  entry: number | null;
  stopLoss: number | null;
  tp1: number | null;
  tp2: number | null;
  risk: number | null;
  reason: string;
}

export function xauH1BreakoutLevels(direction: 'BUY' | 'SELL', entry: number, risk: number) {
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const buy = direction === 'BUY';
  return {
    stopLoss: r2(buy ? entry - risk : entry + risk),
    tp1: r2(buy ? entry + XAU_H1_BREAKOUT.tp1R * risk : entry - XAU_H1_BREAKOUT.tp1R * risk),
    tp2: r2(buy ? entry + XAU_H1_BREAKOUT.tp2R * risk : entry - XAU_H1_BREAKOUT.tp2R * risk),
  };
}

export function evaluateXauH1Breakout(h1: readonly OHLCVCandle[]): XauH1BreakoutDecision {
  const k = h1.length - 1;
  const baseWait = (ts: number, reason: string): XauH1BreakoutDecision => ({
    timestamp: ts,
    symbol: 'XAU/USD',
    strategyId: XAU_H1_BREAKOUT.id,
    action: 'WAIT',
    confidence: 0,
    entry: null,
    stopLoss: null,
    tp1: null,
    tp2: null,
    risk: null,
    reason,
  });

  if (k < XAU_H1_BREAKOUT.warmup) {
    return baseWait(h1.at(-1)?.time ?? 0, 'Not enough closed H1 candles.');
  }
  const bar = h1[k]!;
  const closeTime = bar.time + 3600;
  if (bar.isConfirmed === false) {
    return baseWait(closeTime, 'Latest H1 candle is still forming.');
  }
  if (!isXauActiveSession(closeTime)) {
    return baseWait(closeTime, 'Outside XAU active session (01:00-20:00 UTC rollover pause).');
  }

  const closes = h1.map((c) => c.close);
  const e20 = ema(closes, 20)[k]!;
  const e50 = ema(closes, 50)[k]!;
  const a14 = atr(h1, 14)[k]!;
  if (!(a14 > 0)) return baseWait(closeTime, 'H1 ATR unavailable.');

  let hi = -Infinity;
  let lo = Infinity;
  for (let j = k - XAU_H1_BREAKOUT.lookback; j < k; j++) {
    if (h1[j]!.high > hi) hi = h1[j]!.high;
    if (h1[j]!.low < lo) lo = h1[j]!.low;
  }

  const bull = bar.close > hi && e20 > e50;
  const bear = bar.close < lo && e20 < e50;
  if (!bull && !bear) {
    const bias = e20 > e50 ? 'BULLISH' : e20 < e50 ? 'BEARISH' : 'FLAT';
    return baseWait(
      closeTime,
      `H1 EMA20/50 is ${bias}, waiting for H1 close past 12-bar Donchian (${hi.toFixed(2)} / ${lo.toFixed(2)}).`,
    );
  }

  const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
  const risk = Math.round(Math.max(XAU_H1_BREAKOUT.minSl, Math.min(XAU_H1_BREAKOUT.maxSl, XAU_H1_BREAKOUT.slAtrMult * a14)) * 100) / 100;
  const entry = Math.round(bar.close * 100) / 100;
  const lv = xauH1BreakoutLevels(direction, entry, risk);

  return {
    timestamp: closeTime,
    symbol: 'XAU/USD',
    strategyId: XAU_H1_BREAKOUT.id,
    action: direction,
    confidence: 82,
    entry,
    stopLoss: lv.stopLoss,
    tp1: lv.tp1,
    tp2: lv.tp2,
    risk,
    reason: `H1 Donchian 12 ${direction} breakout (${bull ? '>' + hi.toFixed(2) : '<' + lo.toFixed(2)}) with EMA20${bull ? '>' : '<'}EMA50; SL $${risk.toFixed(2)}, TP1 1.5R (BE), TP2 4R.`,
  };
}

/**
 * ICT M15 Fair Value Gap (FVG) Retest + H1 Trend Partner.
 * Backtested on 120d XAUUSDT (0.01 lot, $0.35 cost, Auto BE):
 * - Standalone: 228 trades, 55.7% WR, PF 1.34 (IS 1.18 / OOS 1.50), +$301.2, MaxSL 6
 * - Combined with Intelligent XAUUSD M5: 467 trades (3.9/d), 54.2% WR, PF 1.33 (IS 1.09 / OOS 1.61), +$618.8, SL $5-$10
 */
export const XAU_M15_FVG = {
  id: 'intelligent-xau-m15-fvg',
  name: 'Intelligent XAU ICT M15 FVG Â· Demo',
  warmup: 60,
  minGapAtr: 0.25,
  minDispAtr: 0.6,
  maxAgeM15Bars: 12,
  slAtrMult: 2.0,
  minSl: 5,
  maxSl: 10,
  tp1R: 1.2,
  tp2R: 3.0,
} as const;

export interface XauM15FvgDecision {
  timestamp: number;
  symbol: 'XAU/USD';
  strategyId: typeof XAU_M15_FVG.id;
  action: 'BUY' | 'SELL' | 'WAIT';
  confidence: number;
  entry: number | null;
  stopLoss: number | null;
  tp1: number | null;
  tp2: number | null;
  risk: number | null;
  fvgTop: number | null;
  fvgBottom: number | null;
  reason: string;
}

export function evaluateXauM15Fvg(
  m5: readonly OHLCVCandle[],
  m15: readonly OHLCVCandle[],
  h1: readonly OHLCVCandle[],
): XauM15FvgDecision {
  const k = m5.length - 1;
  const wait = (ts: number, reason: string): XauM15FvgDecision => ({
    timestamp: ts,
    symbol: 'XAU/USD',
    strategyId: XAU_M15_FVG.id,
    action: 'WAIT',
    confidence: 0,
    entry: null,
    stopLoss: null,
    tp1: null,
    tp2: null,
    risk: null,
    fvgTop: null,
    fvgBottom: null,
    reason,
  });

  if (k < XAU_M15_FVG.warmup) return wait(m5.at(-1)?.time ?? 0, 'Not enough closed M5 candles.');
  const bar = m5[k]!;
  const closeTime = bar.time + 300;
  if (bar.isConfirmed === false) return wait(closeTime, 'Latest M5 candle still forming.');
  if (!isXauActiveSession(closeTime)) return wait(closeTime, 'Outside XAU active session (01:00-20:00 UTC).');

  const h1Idx = lastClosedIndex(h1, 3600, closeTime);
  const m15Idx = lastClosedIndex(m15, 900, closeTime);
  if (h1Idx < XAU_M15_FVG.warmup || m15Idx < XAU_M15_FVG.warmup) {
    return wait(closeTime, 'Not enough closed H1 or M15 candles.');
  }

  // H1 strict trend confirmation (Close > EMA20 > EMA50 or opposite)
  const h1Slice = h1.slice(0, h1Idx + 1);
  const h1Closes = h1Slice.map((c) => c.close);
  const h1E20 = ema(h1Closes, 20)[h1Idx]!;
  const h1E50 = ema(h1Closes, 50)[h1Idx]!;
  const h1Close = h1[h1Idx]!.close;
  const h1Bull = h1Close > h1E20 && h1E20 > h1E50;
  const h1Bear = h1Close < h1E20 && h1E20 < h1E50;
  if (!h1Bull && !h1Bear) {
    return wait(closeTime, 'H1 trend not cleanly aligned (EMA20/EMA50/Close).');
  }
  const wantDir: 'BUY' | 'SELL' = h1Bull ? 'BUY' : 'SELL';
  const buy = wantDir === 'BUY';

  // Scan recent closed M15 bars (newest first) for an unmitigated Fair Value Gap in H1 direction
  const m15Slice = m15.slice(0, m15Idx + 1);
  const m15AtrArr = atr(m15Slice, 14);
  const m5Slice = m5.slice(Math.max(0, k - 120), k + 1);
  const m5Atr = atr(m5Slice, 14)[m5Slice.length - 1]!;
  if (!(m5Atr > 0)) return wait(closeTime, 'M5 ATR unavailable.');

  const startScan = Math.max(2, m15Idx - XAU_M15_FVG.maxAgeM15Bars);
  for (let i = m15Idx; i >= startScan; i--) {
    const a15 = m15AtrArr[i]!;
    if (!(a15 > 0)) continue;
    const c0 = m15[i - 2]!;
    const c1 = m15[i - 1]!;
    const c2 = m15[i]!;
    const disp = Math.abs(c1.close - c1.open);
    if (disp < XAU_M15_FVG.minDispAtr * a15) continue;

    let fvgTop: number | null = null;
    let fvgBot: number | null = null;
    if (buy && c2.low > c0.high && c2.low - c0.high >= XAU_M15_FVG.minGapAtr * a15 && c1.close > c1.open) {
      fvgTop = c2.low;
      fvgBot = c0.high;
    } else if (!buy && c2.high < c0.low && c0.low - c2.high >= XAU_M15_FVG.minGapAtr * a15 && c1.close < c1.open) {
      fvgTop = c0.low;
      fvgBot = c2.high;
    }
    if (fvgTop == null || fvgBot == null) continue;

    const fvgBornTime = c2.time + 900;
    if (bar.time < fvgBornTime) continue;

    // Ensure FVG was not already mitigated/invalidated on an earlier M5 bar after formation
    let alreadyMitigated = false;
    for (let j = k - 1; j >= 0 && m5[j]!.time >= fvgBornTime; j--) {
      const prev = m5[j]!;
      const touchedBefore = buy ? prev.low <= fvgTop : prev.high >= fvgBot;
      if (touchedBefore) {
        alreadyMitigated = true;
        break;
      }
    }
    if (alreadyMitigated) continue;

    // Check current closed M5 candle retest & confirmation inside the M15 FVG
    const touchedNow = buy
      ? bar.low <= fvgTop && bar.close > fvgBot && bar.close > bar.open
      : bar.high >= fvgBot && bar.close < fvgTop && bar.close < bar.open;
    if (!touchedNow) continue;

    const risk = Math.round(Math.max(XAU_M15_FVG.minSl, Math.min(XAU_M15_FVG.maxSl, XAU_M15_FVG.slAtrMult * m5Atr)) * 100) / 100;
    const entry = Math.round(bar.close * 100) / 100;
    const lv = balancedScalpLevels(wantDir, entry, risk);

    return {
      timestamp: closeTime,
      symbol: 'XAU/USD',
      strategyId: XAU_M15_FVG.id,
      action: wantDir,
      confidence: 86,
      entry,
      stopLoss: lv.stopLoss,
      tp1: lv.tp1,
      tp2: lv.tp2,
      risk,
      fvgTop: Math.round(fvgTop * 100) / 100,
      fvgBottom: Math.round(fvgBot * 100) / 100,
      reason: `ICT M15 FVG [${fvgBot.toFixed(2)}â€“${fvgTop.toFixed(2)}] retest + H1 ${buy ? 'BULLISH' : 'BEARISH'} trend; SL $${risk.toFixed(2)}, TP1 1.2R (BE), TP2 3R.`,
    };
  }

  return wait(closeTime, `H1 ${buy ? 'BULLISH' : 'BEARISH'}, waiting for M5 retest into unmitigated M15 FVG.`);
}
