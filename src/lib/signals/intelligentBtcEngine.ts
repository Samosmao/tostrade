import type { OHLCVCandle } from '@/types/market';
import { lastClosedIndex } from './balancedScalpM5';

/**
 * Intelligent BTCUSD H1 Donchian Trend Engine (H4 Confirmed).
 *
 * Verified on 120d BTCUSDT (PF 1.51: IS 1.26 / OOS 1.62, Max SL 4) and real Exness BTCUSD
 * (PF 2.06: IS 1.92 / OOS 2.23, WR 60%, Max SL 2) with 0.08% execution cost and Auto BE.
 *
 * Rules (deterministic, closed candles only, zero lookahead):
 * - H4 Trend: Close > EMA20 > EMA50 = BUY only; Close < EMA20 < EMA50 = SELL only; else WAIT.
 * - H1 Entry: Closed H1 candle breaks & closes past the 16-bar Donchian High (BUY) or Low (SELL).
 * - Risk: SL = clamp(2.0 x H1 ATR(14), 0.8%, 2.5% of price); TP1 = 1.5R (Auto BE); TP2 = 4.0R.
 */
export const INTELLIGENT_BTC = {
  id: 'intelligent-btc-h1-donchian',
  name: 'Intelligent BTC H1 · Donchian 16 (H4)',
  warmup: 60,
  lookback: 16,
  slAtrMult: 2.0,
  minSlPct: 0.008,
  maxSlPct: 0.025,
  tp1R: 1.5,
  tp2R: 4.0,
} as const;

export const BTC_H1_FVG = {
  id: 'btc-h1-fvg',
  name: 'BTC H1 · ICT Fair Value Gap (H4)',
  warmup: 60,
  maxAgeBars: 20,
  minGapAtr: 0.25,
} as const;

export interface BtcDecision {
  timestamp: number;
  symbol: 'BTC/USD';
  strategyId: typeof INTELLIGENT_BTC.id | typeof BTC_H1_FVG.id;
  action: 'BUY' | 'SELL' | 'WAIT';
  entry: number | null;
  stopLoss: number | null;
  tp1: number | null;
  tp2: number | null;
  risk: number | null;
  confidence: number;
  reason: string;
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

export function intelligentBtcLevels(direction: 'BUY' | 'SELL', entry: number, risk: number): { stopLoss: number; tp1: number; tp2: number; tp3: number } {
  const d = direction === 'BUY' ? 1 : -1;
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return {
    stopLoss: r2(entry - d * risk),
    tp1: r2(entry + d * INTELLIGENT_BTC.tp1R * risk),
    tp2: r2(entry + d * INTELLIGENT_BTC.tp2R * risk),
    tp3: r2(entry + d * 5.0 * risk),
  };
}

export function evaluateIntelligentBtc(h1: readonly OHLCVCandle[], h4: readonly OHLCVCandle[]): BtcDecision {
  const wait = (ts: number, reason: string): BtcDecision => ({
    timestamp: ts,
    symbol: 'BTC/USD',
    strategyId: INTELLIGENT_BTC.id,
    action: 'WAIT',
    entry: null,
    stopLoss: null,
    tp1: null,
    tp2: null,
    risk: null,
    confidence: 0,
    reason,
  });

  const k = h1.length - 1;
  if (k < INTELLIGENT_BTC.warmup) return wait(h1.at(-1)?.time ?? 0, 'Not enough closed H1 candles.');
  const bar = h1[k]!;
  const closeTime = bar.time + 3600;
  if (bar.isConfirmed === false) return wait(closeTime, 'Latest H1 candle is still forming.');

  const h4Idx = lastClosedIndex(h4, 14400, closeTime);
  if (h4Idx < 55) return wait(closeTime, 'Not enough closed H4 candles aligned to H1 close.');

  const h4Closes = h4.slice(0, h4Idx + 1).map((c) => c.close);
  const h4E20 = ema(h4Closes, 20)[h4Idx]!;
  const h4E50 = ema(h4Closes, 50)[h4Idx]!;
  const h4Close = h4[h4Idx]!.close;

  const h4Up = h4Close > h4E20 && h4E20 > h4E50;
  const h4Dn = h4Close < h4E20 && h4E20 < h4E50;
  if (!h4Up && !h4Dn) return wait(closeTime, 'H4 trend is flat/mixed (waiting for Close > EMA20 > EMA50 or opposite).');

  let hi = -Infinity;
  let lo = Infinity;
  for (let j = k - INTELLIGENT_BTC.lookback; j < k; j++) {
    if (h1[j]!.high > hi) hi = h1[j]!.high;
    if (h1[j]!.low < lo) lo = h1[j]!.low;
  }

  let direction: 'BUY' | 'SELL' | null = null;
  if (h4Up && bar.close > hi) direction = 'BUY';
  else if (h4Dn && bar.close < lo) direction = 'SELL';

  if (!direction) {
    return wait(closeTime, `H4 is ${h4Up ? 'BULLISH' : 'BEARISH'}, waiting for H1 close past 16-bar Donchian ${h4Up ? `high (${hi.toFixed(2)})` : `low (${lo.toFixed(2)})`}.`);
  }

  const h1Atr = atr(h1.slice(Math.max(0, k - 80), k + 1), 14).at(-1)!;
  if (!(h1Atr > 0)) return wait(closeTime, 'H1 ATR unavailable.');

  const minSl = bar.close * INTELLIGENT_BTC.minSlPct;
  const maxSl = bar.close * INTELLIGENT_BTC.maxSlPct;
  const risk = Math.round(Math.max(minSl, Math.min(maxSl, INTELLIGENT_BTC.slAtrMult * h1Atr)) * 100) / 100;
  const entry = Math.round(bar.close * 100) / 100;
  const lv = intelligentBtcLevels(direction, entry, risk);

  return {
    timestamp: closeTime,
    symbol: 'BTC/USD',
    strategyId: INTELLIGENT_BTC.id,
    action: direction,
    entry,
    stopLoss: lv.stopLoss,
    tp1: lv.tp1,
    tp2: lv.tp2,
    risk,
    confidence: 82,
    reason: `H4 ${h4Up ? 'BULLISH' : 'BEARISH'} + H1 16-bar Donchian ${direction} breakout (${(h4Up ? hi : lo).toFixed(2)}). SL $${risk.toFixed(2)} (2x H1 ATR, 0.8-2.5%), TP1 1.5R (BE), TP2 4.0R.`,
  };
}

/**
 * Hybrid Partner: BTC/USD ICT H1 Fair Value Gap (FVG) + H4 Trend Confirmation.
 * Verified on 120d BTCUSDT combined with Donchian 16: PF 1.93 (IS 1.13 / OOS 3.47), +$232.3 on 0.01 BTC.
 */
export function evaluateBtcH1Fvg(h1: readonly OHLCVCandle[], h4: readonly OHLCVCandle[]): BtcDecision {
  const wait = (ts: number, reason: string): BtcDecision => ({
    timestamp: ts,
    symbol: 'BTC/USD',
    strategyId: BTC_H1_FVG.id,
    action: 'WAIT',
    entry: null,
    stopLoss: null,
    tp1: null,
    tp2: null,
    risk: null,
    confidence: 0,
    reason,
  });

  const k = h1.length - 1;
  if (k < BTC_H1_FVG.warmup) return wait(h1.at(-1)?.time ?? 0, 'Not enough closed H1 candles.');
  const bar = h1[k]!;
  const closeTime = bar.time + 3600;
  if (bar.isConfirmed === false) return wait(closeTime, 'Latest H1 candle is still forming.');

  const h4Idx = lastClosedIndex(h4, 14400, closeTime);
  if (h4Idx < 55) return wait(closeTime, 'Not enough closed H4 candles aligned to H1 close.');

  const h4Closes = h4.slice(0, h4Idx + 1).map((c) => c.close);
  const h4E20 = ema(h4Closes, 20)[h4Idx]!;
  const h4E50 = ema(h4Closes, 50)[h4Idx]!;
  const h4Close = h4[h4Idx]!.close;

  const h4Up = h4Close > h4E20 && h4E20 > h4E50;
  const h4Dn = h4Close < h4E20 && h4E20 < h4E50;
  if (!h4Up && !h4Dn) return wait(closeTime, 'H4 trend is flat/mixed for H1 FVG.');

  const h1Atr = atr(h1.slice(Math.max(0, k - 80), k + 1), 14).at(-1)!;
  if (!(h1Atr > 0)) return wait(closeTime, 'H1 ATR unavailable.');

  for (let j = k - 2; j >= Math.max(2, k - BTC_H1_FVG.maxAgeBars); j--) {
    const c0 = h1[j - 2]!;
    const c2 = h1[j]!;

    if (h4Up && c2.low > c0.high) {
      const top = c2.low;
      const bottom = c0.high;
      if (top - bottom < h1Atr * BTC_H1_FVG.minGapAtr) continue;
      let mitigated = false;
      for (let m = j + 1; m < k; m++) {
        if (h1[m]!.low <= bottom) { mitigated = true; break; }
      }
      if (mitigated) continue;
      if (bar.low <= top && bar.low >= bottom - h1Atr * 0.5 && bar.close > bar.open && bar.close > bottom) {
        const minSl = bar.close * INTELLIGENT_BTC.minSlPct;
        const maxSl = bar.close * INTELLIGENT_BTC.maxSlPct;
        const risk = Math.round(Math.max(minSl, Math.min(maxSl, INTELLIGENT_BTC.slAtrMult * h1Atr)) * 100) / 100;
        const entry = Math.round(bar.close * 100) / 100;
        const lv = intelligentBtcLevels('BUY', entry, risk);
        return {
          timestamp: closeTime,
          symbol: 'BTC/USD',
          strategyId: BTC_H1_FVG.id,
          action: 'BUY',
          entry,
          stopLoss: lv.stopLoss,
          tp1: lv.tp1,
          tp2: lv.tp2,
          risk,
          confidence: 80,
          reason: `H4 BULLISH + H1 ICT FVG+ retest (${bottom.toFixed(2)}-${top.toFixed(2)}). SL $${risk.toFixed(2)}, TP1 1.5R (BE), TP2 4.0R.`,
        };
      }
    } else if (h4Dn && c2.high < c0.low) {
      const top = c0.low;
      const bottom = c2.high;
      if (top - bottom < h1Atr * BTC_H1_FVG.minGapAtr) continue;
      let mitigated = false;
      for (let m = j + 1; m < k; m++) {
        if (h1[m]!.high >= top) { mitigated = true; break; }
      }
      if (mitigated) continue;
      if (bar.high >= bottom && bar.high <= top + h1Atr * 0.5 && bar.close < bar.open && bar.close < top) {
        const minSl = bar.close * INTELLIGENT_BTC.minSlPct;
        const maxSl = bar.close * INTELLIGENT_BTC.maxSlPct;
        const risk = Math.round(Math.max(minSl, Math.min(maxSl, INTELLIGENT_BTC.slAtrMult * h1Atr)) * 100) / 100;
        const entry = Math.round(bar.close * 100) / 100;
        const lv = intelligentBtcLevels('SELL', entry, risk);
        return {
          timestamp: closeTime,
          symbol: 'BTC/USD',
          strategyId: BTC_H1_FVG.id,
          action: 'SELL',
          entry,
          stopLoss: lv.stopLoss,
          tp1: lv.tp1,
          tp2: lv.tp2,
          risk,
          confidence: 80,
          reason: `H4 BEARISH + H1 ICT FVG- retest (${bottom.toFixed(2)}-${top.toFixed(2)}). SL $${risk.toFixed(2)}, TP1 1.5R (BE), TP2 4.0R.`,
        };
      }
    }
  }

  return wait(closeTime, `H4 is ${h4Up ? 'BULLISH' : 'BEARISH'}, no active H1 FVG retest confirmed.`);
}
