/**
 * Market regime: is price trending or moving sideways? Read from ADX(14) on the signal timeframe.
 * A trend-following strategy and a reversal strategy answer opposite questions, so the regime says
 * which of them is worth listening to on this candle.
 */
import type { OHLCVCandle } from '@/types/market';

export type Regime = 'TRENDING' | 'RANGING' | 'MIXED';
export type StrategyStyle = 'TREND' | 'REVERSAL' | 'ANY';

export const ADX_TRENDING = 25;
export const ADX_RANGING = 20;

/** Wilder's ADX of the last candle, or null when there is not enough history. */
export function adx(candles: readonly OHLCVCandle[], period = 14): number | null {
  if (candles.length < period * 2 + 1) return null;
  let tr = 0, plus = 0, minus = 0;
  const dx: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i]!, p = candles[i - 1]!;
    const up = c.high - p.high, down = p.low - c.low;
    const t = Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close));
    const pd = up > down && up > 0 ? up : 0;
    const md = down > up && down > 0 ? down : 0;
    if (i <= period) { tr += t; plus += pd; minus += md; if (i < period) continue; }
    else { tr = tr - tr / period + t; plus = plus - plus / period + pd; minus = minus - minus / period + md; }
    const pdi = tr > 0 ? (100 * plus) / tr : 0, mdi = tr > 0 ? (100 * minus) / tr : 0;
    dx.push(pdi + mdi > 0 ? (100 * Math.abs(pdi - mdi)) / (pdi + mdi) : 0);
  }
  if (dx.length < period) return null;
  let value = dx.slice(0, period).reduce((n, v) => n + v, 0) / period;
  for (let i = period; i < dx.length; i++) value = (value * (period - 1) + dx[i]!) / period;
  return value;
}

/** Wilder's ATR of the last candle, or null when there is not enough history. */
export function atr(candles: readonly OHLCVCandle[], period = 14): number | null {
  if (candles.length < period + 1) return null;
  let value = 0;
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i]!, p = candles[i - 1]!;
    const t = Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close));
    value = i <= period ? value + t / period : (value * (period - 1) + t) / period;
  }
  return value;
}

export const classifyRegime = (value: number | null): Regime => (value === null ? 'MIXED' : value >= ADX_TRENDING ? 'TRENDING' : value < ADX_RANGING ? 'RANGING' : 'MIXED');

/** What each built-in strategy is built for. */
export const STRATEGY_STYLE: Record<string, StrategyStyle> = {
  'preset-ema-trend': 'TREND',
  'preset-rsi-macd': 'TREND',
  'preset-breakout-retest': 'TREND',
  'preset-mtf-confluence': 'TREND',
  'preset-sr-reversal': 'REVERSAL',
  'preset-bollinger-mr': 'REVERSAL',
  'preset-m5-scalping': 'ANY',
  'preset-smc': 'ANY',
};

/** Trend strategies sit out a sideways market, reversal strategies sit out a trend; in between everyone votes. */
export function suitsRegime(strategyId: string, regime: Regime): boolean {
  const style = STRATEGY_STYLE[strategyId] ?? 'ANY';
  if (regime === 'TRENDING') return style !== 'REVERSAL';
  if (regime === 'RANGING') return style !== 'TREND';
  return true;
}
