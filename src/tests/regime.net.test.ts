import { describe, expect, it } from 'vitest';
import { rsi, signalCautions } from '@/lib/signals/cautions';
import { adx, atr, classifyRegime, suitsRegime } from '@/lib/signals/regime';
import type { OHLCVCandle } from '@/types/market';

const bar = (i: number, close: number, spread = 1): OHLCVCandle => ({ time: i * 900, open: close - 0.2, high: close + spread / 2, low: close - spread / 2, close, volume: 1, isConfirmed: true }) as OHLCVCandle;
const trend = Array.from({ length: 80 }, (_, i) => bar(i, 100 + i));
const flat = Array.from({ length: 80 }, (_, i) => bar(i, 100 + (i % 2 ? 0.3 : -0.3)));

describe('market regime', () => {
  it('reads a steady climb as trending and a zigzag as ranging', () => {
    expect(adx(trend)!).toBeGreaterThan(40);
    expect(classifyRegime(adx(trend))).toBe('TRENDING');
    expect(classifyRegime(adx(flat))).toBe('RANGING');
    expect(classifyRegime(null)).toBe('MIXED');
    expect(adx(trend.slice(0, 20))).toBeNull();
  });

  it('keeps each strategy to the market it was built for', () => {
    expect(suitsRegime('preset-ema-trend', 'RANGING')).toBe(false);
    expect(suitsRegime('preset-ema-trend', 'TRENDING')).toBe(true);
    expect(suitsRegime('preset-sr-reversal', 'TRENDING')).toBe(false);
    expect(suitsRegime('preset-sr-reversal', 'RANGING')).toBe(true);
    expect(suitsRegime('preset-smc', 'RANGING')).toBe(true);
    expect(suitsRegime('preset-bollinger-mr', 'MIXED')).toBe(true);
  });
});

describe('signal cautions', () => {
  it('measures volatility and strength', () => {
    expect(atr(flat)!).toBeGreaterThan(0.9);
    expect(rsi(trend)!).toBe(100);
  });

  it('warns about a tight stop, an overbought buy, drift, news and dissent', () => {
    const last = trend.at(-1)!.close;
    const notes = signalCautions({ direction: 'BUY', entry: last, stopLoss: last - 0.5, tp1: last + 10, candles: trend, timeframe: 'M15', regime: 'TRENDING', adx: 50, drift: 0.2, minutesToNews: 45, strategiesAgainst: 1 });
    expect(notes.some((n) => n.startsWith('Stop is tight'))).toBe(true);
    expect(notes.some((n) => n.startsWith('TP1 is far'))).toBe(true);
    expect(notes).toContain('Overbought (RSI 100)');
    expect(notes).toContain('Price already moved 20% of the stop distance since the setup');
    expect(notes.length).toBeLessThanOrEqual(6);
  });

  it('says nothing when nothing is wrong', () => {
    const mid = Array.from({ length: 80 }, (_, i) => bar(i, 100 + Math.sin(i / 3) * 4, 2));
    const entry = 100;
    const notes = signalCautions({ direction: 'SELL', entry, stopLoss: entry + 3.2, tp1: entry - 3, candles: [...mid, bar(80, entry, 2)], timeframe: 'M15', regime: 'MIXED', adx: 22 });
    expect(notes).toEqual([]);
  });
});
