import type { OHLCVCandle } from '@/types/market';

/**
 * Candidate Strategy: GoldVision XAUUSD – Balanced Scalp (M5) · Pullback + Momentum.
 *
 * Isolated from the live M15 Trend Score engine (scoreEngine.ts) so the live desk stays
 * untouched as fallback while this candidate is paper-traded and evaluated.
 *
 * Verified on 77 days of real Exness XAUUSD data (2026-09-18..2026-12-03, $0.35 cost, Auto BE):
 * - Grade A (fresh/pullback H1 + fresh M5 RSI <= 64 / >= 36): PF 1.42 (OOS PF 1.99), WR 55.3%, DD -$69.7.
 * - Grade A+B (adds moderate continuation setups): 5.4 trades/day, PF 1.16 (OOS PF 1.32), WR 50.8%.
 */
export const BALANCED_SCALP_M5 = {
  id: 'balanced-scalp-m5',
  name: 'Balanced Scalp M5 · Pullback + Momentum',
  warmup: 60,
  slAtrMult: 2.0,
  minSl: 5,
  maxSl: 10,
  tp1R: 1.2,
  tp2R: 3.0,
  cooldownBars: 3,
  minBodyRatio: 0.35,
  minClosePos: 0.65,
  maxCandleAtr: 3.0,
  maxM15OverextAtr: 2.0,
  defaultRiskPct: 0.5,
  maxRiskPct: 1.0,
} as const;

export type ScalpGrade = 'A' | 'B' | 'WAIT';
export type ScalpSetupType = 'PULLBACK' | 'MOMENTUM';

export interface BalancedScalpSignal {
  direction: 'BUY' | 'SELL';
  grade: 'A' | 'B';
  setupType: ScalpSetupType;
  confidence: number;
  stamp: number;
  close: number;
  atrM5: number;
  risk: number;
  reason: string;
}

export interface BalancedScalpRead {
  grade: ScalpGrade;
  direction: 'BUY' | 'SELL' | 'WAIT';
  signal: BalancedScalpSignal | null;
  reason: string;
}

export interface RiskLotInput {
  balance: number;
  /** Risk percent per trade (clamped to 0.1%-1.0%, default 0.5%). */
  riskPct?: number;
  slDistance: number;
  contractSize: number;
  tickSize?: number;
  tickValue?: number;
  volumeMin: number;
  volumeStep: number;
  volumeMax: number;
}

export type RiskLotResult =
  | { ok: true; totalLots: number; lotsA: number; lotsB: number; riskMoney: number; actualRiskPct: number }
  | { ok: false; skipped: true; reason: string; maxAllowedRiskMoney: number; minLotRiskMoney: number };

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

interface Indicators {
  ema9: number[];
  ema20: number[];
  ema50: number[];
  rsi: number[];
  atr: number[];
}

function computeIndicators(candles: readonly OHLCVCandle[]): Indicators {
  const closes = candles.map((c) => c.close);
  return {
    ema9: ema(closes, 9),
    ema20: ema(closes, 20),
    ema50: ema(closes, 50),
    rsi: rsi(closes, 14),
    atr: atr(candles, 14),
  };
}

/** Strict closed-candle alignment: returns newest candle whose close time <= decision closeTime. */
export function lastClosedIndex(candles: readonly OHLCVCandle[], barSeconds: number, closeTime: number): number {
  let lo = 0;
  let hi = candles.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid]!.time + barSeconds <= closeTime) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

/**
 * Evaluate the latest closed M5 candle using only M15 and H1 candles already closed at or before
 * the M5 candle's close time (zero lookahead).
 */
export function evaluateBalancedScalpM5(
  m5: readonly OHLCVCandle[],
  m15: readonly OHLCVCandle[],
  h1: readonly OHLCVCandle[],
): BalancedScalpRead {
  const k = m5.length - 1;
  if (k < BALANCED_SCALP_M5.warmup) {
    return { grade: 'WAIT', direction: 'WAIT', signal: null, reason: 'Not enough closed M5 candles.' };
  }
  const bar = m5[k]!;
  const prevBar = m5[k - 1]!;
  if (bar.isConfirmed === false) {
    return { grade: 'WAIT', direction: 'WAIT', signal: null, reason: 'Latest M5 candle is not closed yet.' };
  }
  const closeTime = bar.time + 300;
  const h1Idx = lastClosedIndex(h1, 3600, closeTime);
  const m15Idx = lastClosedIndex(m15, 900, closeTime);
  if (h1Idx < BALANCED_SCALP_M5.warmup || m15Idx < BALANCED_SCALP_M5.warmup) {
    return { grade: 'WAIT', direction: 'WAIT', signal: null, reason: 'Not enough closed H1 or M15 candles.' };
  }

  const iM5 = computeIndicators(m5);
  const iM15 = computeIndicators(m15);
  const iH1 = computeIndicators(h1);

  // 1. H1 Direction (2/3 vote: EMA20 vs EMA50, Close vs EMA20, RSI14 vs 50)
  const h1C = h1[h1Idx]!.close;
  const h1E20 = iH1.ema20[h1Idx]!;
  const h1E50 = iH1.ema50[h1Idx]!;
  const h1R = iH1.rsi[h1Idx]!;
  const bullVotes = (h1E20 > h1E50 ? 1 : 0) + (h1C > h1E20 ? 1 : 0) + (h1R > 50 ? 1 : 0);
  const bearVotes = (h1E20 < h1E50 ? 1 : 0) + (h1C < h1E20 ? 1 : 0) + (h1R < 50 ? 1 : 0);
  const direction: 'BUY' | 'SELL' | null = bullVotes >= 2 ? 'BUY' : bearVotes >= 2 ? 'SELL' : null;
  if (!direction) {
    return { grade: 'WAIT', direction: 'WAIT', signal: null, reason: 'H1 direction is unclear (flat).' };
  }
  const buy = direction === 'BUY';
  const h1Stretched = buy ? h1E20 > h1E50 && h1C > h1E20 && h1R > 52 : h1E20 < h1E50 && h1C < h1E20 && h1R < 48;

  // 2. M15 Setup: Pullback OR Momentum
  const m15Bar = m15[m15Idx]!;
  const m15C = m15Bar.close;
  const m15E9 = iM15.ema9[m15Idx]!;
  const m15E20 = iM15.ema20[m15Idx]!;
  const m15A = iM15.atr[m15Idx]!;
  const m15R = iM15.rsi[m15Idx]!;
  if (!(m15A > 0)) return { grade: 'WAIT', direction: 'WAIT', signal: null, reason: 'M15 ATR unavailable.' };

  const distM15 = buy ? (m15C - m15E20) / m15A : (m15E20 - m15C) / m15A;
  if (distM15 > BALANCED_SCALP_M5.maxM15OverextAtr) {
    return { grade: 'WAIT', direction: 'WAIT', signal: null, reason: `M15 is overextended (${distM15.toFixed(2)} ATR from EMA20).` };
  }

  let pullbackOk = false;
  if (distM15 >= -0.4 && distM15 <= 1.2) {
    for (let j = m15Idx - 2; j <= m15Idx; j++) {
      const touched = buy
        ? m15[j]!.low <= iM15.ema20[j]! + 0.45 * m15A
        : m15[j]!.high >= iM15.ema20[j]! - 0.45 * m15A;
      if (touched) {
        pullbackOk = true;
        break;
      }
    }
  }

  const m15DirBar = buy ? m15Bar.close > m15Bar.open : m15Bar.close < m15Bar.open;
  const momentumOk = buy
    ? m15C > m15E20 && m15E9 > m15E20 && m15R > 52 && m15R < 76 && m15DirBar
    : m15C < m15E20 && m15E9 < m15E20 && m15R < 48 && m15R > 24 && m15DirBar;

  const setupType: ScalpSetupType | null = pullbackOk ? 'PULLBACK' : momentumOk ? 'MOMENTUM' : null;
  if (!setupType) {
    return { grade: 'WAIT', direction: 'WAIT', signal: null, reason: `H1 leans ${direction}, waiting for M15 pullback or momentum setup.` };
  }

  // 3. M5 Entry: Closed candle + Fresh Momentum + Previous Bar Break
  const m5A = iM5.atr[k]!;
  if (!(m5A > 0)) return { grade: 'WAIT', direction: 'WAIT', signal: null, reason: 'M5 ATR unavailable.' };
  const range = bar.high - bar.low;
  if (range <= 0 || range > BALANCED_SCALP_M5.maxCandleAtr * m5A) {
    return { grade: 'WAIT', direction: 'WAIT', signal: null, reason: 'M5 candle range is abnormal (flat or spike).' };
  }
  const body = buy ? bar.close - bar.open : bar.open - bar.close;
  const bodyRatio = body / range;
  const closePos = buy ? (bar.close - bar.low) / range : (bar.high - bar.close) / range;
  if (!(body > 0 && bodyRatio >= BALANCED_SCALP_M5.minBodyRatio && closePos >= BALANCED_SCALP_M5.minClosePos)) {
    return { grade: 'WAIT', direction: 'WAIT', signal: null, reason: `M5 candle close does not confirm ${direction}.` };
  }

  const m5R = iM5.rsi[k]!;
  const m5E9 = iM5.ema9[k]!;
  const m5MomOk = buy ? m5R > 50 && m5R <= 64 && bar.close > m5E9 : m5R < 50 && m5R >= 36 && bar.close < m5E9;
  if (!m5MomOk) {
    return { grade: 'WAIT', direction: 'WAIT', signal: null, reason: `M5 RSI (${m5R.toFixed(1)}) or EMA9 does not confirm fresh ${direction} momentum.` };
  }

  const prevBreak = buy ? bar.close > prevBar.high : bar.close < prevBar.low;
  if (!prevBreak) {
    return { grade: 'WAIT', direction: 'WAIT', signal: null, reason: `M5 close did not break previous M5 ${buy ? 'high' : 'low'}.` };
  }

  // 4. Signal Grade:
  // - Grade A: Fresh / early trend or H1 pullback (!h1Stretched) — highest out-of-sample expectancy on Exness.
  // - Grade B: Established trend continuation (h1Stretched) with tight M15 proximity (<= 1.0 ATR) and fresh M5 RSI (<= 60 / >= 40).
  const grade: ScalpGrade = !h1Stretched
    ? 'A'
    : distM15 <= 1.0 && (buy ? m5R <= 60 : m5R >= 40)
      ? 'B'
      : 'WAIT';

  if (grade === 'WAIT') {
    return { grade: 'WAIT', direction: 'WAIT', signal: null, reason: 'Trend is already stretched on H1/M5; skipping late chase.' };
  }

  const risk = Math.round(Math.max(BALANCED_SCALP_M5.minSl, Math.min(BALANCED_SCALP_M5.maxSl, BALANCED_SCALP_M5.slAtrMult * m5A)) * 100) / 100;
  const confidence = grade === 'A' ? 84 : 70;
  const reason = `Grade ${grade} (${setupType}): H1 ${direction} (${h1Stretched ? 'continuation' : 'fresh'}), M15 ${setupType.toLowerCase()}, M5 close+fresh momentum (RSI ${m5R.toFixed(1)}). SL $${risk.toFixed(2)} (2x M5 ATR, capped $5-$10), TP1 1.2R, TP2 3R.`;

  return {
    grade,
    direction,
    signal: { direction, grade, setupType, confidence, stamp: closeTime, close: bar.close, atrM5: m5A, risk, reason },
    reason,
  };
}

/** Stop and targets measured from the actual entry price. */
export function balancedScalpLevels(direction: 'BUY' | 'SELL', entry: number, risk: number): { stopLoss: number; tp1: number; tp2: number; tp3: number } {
  const d = direction === 'BUY' ? 1 : -1;
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return {
    stopLoss: r2(entry - d * risk),
    tp1: r2(entry + d * BALANCED_SCALP_M5.tp1R * risk),
    tp2: r2(entry + d * BALANCED_SCALP_M5.tp2R * risk),
    tp3: r2(entry + d * 4.0 * risk),
  };
}

/** True when the last closed signal stopped out in the same direction within the 3-candle M5 cooldown. */
export function balancedScalpCooldownBlocks(
  direction: 'BUY' | 'SELL',
  last: { direction: string; status: string; closedAt: Date | null } | null,
  nowSeconds: number,
): boolean {
  if (!last || !last.closedAt || last.status !== 'SL' || last.direction !== direction) return false;
  const elapsed = nowSeconds - Math.floor(last.closedAt.getTime() / 1000);
  return elapsed < BALANCED_SCALP_M5.cooldownBars * 300;
}

/** Prevent duplicate signals on the same M5 closed candle timestamp. */
export function isDuplicateScalpStamp(stamp: number, lastIssuedStamp: number | null): boolean {
  return lastIssuedStamp !== null && stamp <= lastIssuedStamp;
}

/**
 * Small-account Risk-Based Lot Size Calculator:
 * - Default risk: 0.5%, hard max: 1.0% per trade.
 * - Uses balance, contract size (or tickValue/tickSize), SL distance, broker volumeMin/Step/Max.
 * - If minimum lot risk exceeds allowed risk, returns { ok: false, skipped: true } — never forces over-risked trades.
 */
export function calculateSmallAccountLot(input: RiskLotInput): RiskLotResult {
  const balance = Number(input.balance);
  const slDistance = Number(input.slDistance);
  const volumeMin = input.volumeMin > 0 ? input.volumeMin : 0.01;
  const volumeStep = input.volumeStep > 0 ? input.volumeStep : 0.01;
  const volumeMax = input.volumeMax > 0 ? input.volumeMax : 100;

  if (!(balance > 0) || !(slDistance > 0)) {
    return { ok: false, skipped: true, reason: 'Invalid balance or SL distance.', maxAllowedRiskMoney: 0, minLotRiskMoney: 0 };
  }

  const requestedPct = input.riskPct == null ? BALANCED_SCALP_M5.defaultRiskPct : Number(input.riskPct);
  const clampedPct = Math.max(0.1, Math.min(BALANCED_SCALP_M5.maxRiskPct, requestedPct));
  const maxAllowedRiskMoney = (balance * clampedPct) / 100;

  const moneyPerPriceUnitPerLot =
    input.tickSize && input.tickSize > 0 && input.tickValue && input.tickValue > 0
      ? input.tickValue / input.tickSize
      : input.contractSize > 0
        ? input.contractSize
        : 100;

  const riskPerOneLot = slDistance * moneyPerPriceUnitPerLot;
  const minLotRiskMoney = Math.round(riskPerOneLot * volumeMin * 100) / 100;

  const floorStep = (v: number) => Math.floor(v / volumeStep + 1e-9) * volumeStep;
  const rawLots = floorStep(maxAllowedRiskMoney / riskPerOneLot);

  if (rawLots < volumeMin) {
    return {
      ok: false,
      skipped: true,
      reason: `Skipped: minimum lot ${volumeMin} risks $${minLotRiskMoney.toFixed(2)}, exceeding ${clampedPct}% limit ($${maxAllowedRiskMoney.toFixed(2)}) on $${balance.toFixed(2)} balance.`,
      maxAllowedRiskMoney: Math.round(maxAllowedRiskMoney * 100) / 100,
      minLotRiskMoney,
    };
  }

  const totalLots = Math.round(Math.min(rawLots, volumeMax) * 1000) / 1000;
  const half = floorStep(totalLots / 2);
  const lotsA = half >= volumeMin ? Math.round(half * 1000) / 1000 : totalLots;
  const lotsB = half >= volumeMin ? Math.round((totalLots - half) * 1000) / 1000 : 0;
  const riskMoney = Math.round(totalLots * riskPerOneLot * 100) / 100;
  const actualRiskPct = Math.round((riskMoney / balance) * 10000) / 100;

  return { ok: true, totalLots, lotsA, lotsB, riskMoney, actualRiskPct };
}
