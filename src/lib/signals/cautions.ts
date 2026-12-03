/**
 * Cautions: plain warnings attached to a signal when it is issued. They do not block the signal;
 * they tell the member (and the AI panel) what is weak about it, so a signal is never read as
 * better than it is.
 */
import type { OHLCVCandle, Timeframe } from '@/types/market';
import { atr, type Regime } from './regime';

export interface CautionInput {
  direction: 'BUY' | 'SELL';
  entry: number;
  stopLoss: number;
  tp1: number;
  /** Closed candles of the signal timeframe, oldest first. */
  candles: readonly OHLCVCandle[];
  timeframe: Timeframe;
  regime: Regime;
  adx: number | null;
  /** How far price already ran from the setup, as a share of the stop distance (0.2 = 20%). */
  drift?: number | null;
  /** Minutes until the next high-impact US release, when one is scheduled. */
  minutesToNews?: number | null;
  strategiesAgainst?: number;
}

const LOOKBACK = 30;
const one = (v: number) => (Math.round(v * 10) / 10).toFixed(1);

/** Wilder's RSI of the last candle. */
export function rsi(candles: readonly OHLCVCandle[], period = 14): number | null {
  if (candles.length < period + 1) return null;
  let gain = 0, loss = 0;
  for (let i = 1; i < candles.length; i++) {
    const change = candles[i]!.close - candles[i - 1]!.close;
    const g = Math.max(change, 0), l = Math.max(-change, 0);
    if (i <= period) { gain += g / period; loss += l / period; }
    else { gain = (gain * (period - 1) + g) / period; loss = (loss * (period - 1) + l) / period; }
  }
  return loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
}

export function signalCautions(input: CautionInput): string[] {
  const { direction, entry, stopLoss, tp1, candles, timeframe, regime } = input;
  const out: string[] = [];
  const buy = direction === 'BUY';
  const stop = Math.abs(entry - stopLoss);
  const range = atr(candles);

  if (range && range > 0 && stop > 0) {
    const stopAtr = stop / range, targetAtr = Math.abs(tp1 - entry) / range;
    if (stopAtr < 0.8) out.push(`Stop is tight for current volatility (${one(stopAtr)}x ATR)`);
    else if (stopAtr > 3) out.push(`Stop is wide for ${timeframe} (${one(stopAtr)}x ATR)`);
    if (targetAtr > 2.5) out.push(`TP1 is far for ${timeframe} (${one(targetAtr)}x ATR)`);

    const recent = candles.slice(-LOOKBACK - 1, -1);
    if (recent.length >= 10) {
      const high = Math.max(...recent.map((c) => c.high)), low = Math.min(...recent.map((c) => c.low));
      // A stop parked right at the obvious low or high is where everyone else's stop is too.
      if (Math.abs(stopLoss - (buy ? low : high)) <= range * 0.25) out.push(`Stop sits at the recent ${buy ? 'low' : 'high'}, where stops are often swept`);
      const room = buy ? high - entry : entry - low;
      if (room >= 0 && room < range * 0.5) out.push(buy ? 'Entry is right under the recent high (resistance)' : 'Entry is right above the recent low (support)');
    }
  }

  const strength = rsi(candles);
  if (strength !== null) {
    if (buy && strength >= 70) out.push(`Overbought (RSI ${Math.round(strength)})`);
    if (!buy && strength <= 30) out.push(`Oversold (RSI ${Math.round(strength)})`);
  }
  if (regime === 'RANGING') out.push(`Sideways market${input.adx != null ? ` (ADX ${Math.round(input.adx)})` : ''}: moves tend to be short`);
  if (input.drift != null && input.drift >= 0.15) out.push(`Price already moved ${Math.round(input.drift * 100)}% of the stop distance since the setup`);
  if (input.minutesToNews != null && input.minutesToNews >= 0 && input.minutesToNews <= 120) out.push(`High-impact US news in ${Math.round(input.minutesToNews)} min`);
  if (input.strategiesAgainst) out.push(`${input.strategiesAgainst} ${input.strategiesAgainst === 1 ? 'strategy points' : 'strategies point'} the other way`);
  return out.slice(0, 6);
}
