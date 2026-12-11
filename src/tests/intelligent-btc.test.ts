import { describe, expect, it } from 'vitest';
import { BTC_H1_FVG, evaluateBtcH1Fvg, evaluateIntelligentBtc, INTELLIGENT_BTC, intelligentBtcLevels } from '@/lib/signals/intelligentBtcEngine';
import type { OHLCVCandle } from '@/types/market';

function makeTrend(seconds: number, dir: 'up' | 'down', count = 80, base = 55000, step = 120): OHLCVCandle[] {
  return Array.from({ length: count }, (_, i) => {
    const s = dir === 'up' ? 1 : -1;
    const close = base + i * step * s;
    const open = close - 50 * s;
    return {
      time: 1_700_000_000 + i * seconds,
      open,
      high: Math.max(open, close) + 80,
      low: Math.min(open, close) - 80,
      close,
      volume: 100,
      isConfirmed: true,
    };
  });
}

describe('Intelligent BTC H1 Donchian 16 (H4 Confirmed)', () => {
  it('fires BUY on H1 16-bar high breakout when H4 is bullish with clamped SL & 1.5R/4.0R targets', () => {
    const h4 = makeTrend(14400, 'up', 70, 50000, 150);
    const endTime = h4.at(-1)!.time + 14400;
    const h1 = makeTrend(3600, 'up', 80, 56000, 20).map((c, i, a) => ({ ...c, time: endTime - (a.length - i) * 3600 }));
    const last = h1[h1.length - 1]!;
    last.close = last.high + 300;
    last.high = last.close + 50;

    const dec = evaluateIntelligentBtc(h1, h4);
    expect(dec.action).toBe('BUY');
    expect(dec.risk).toBeGreaterThanOrEqual(dec.entry! * INTELLIGENT_BTC.minSlPct - 0.1);
    expect(dec.risk).toBeLessThanOrEqual(dec.entry! * INTELLIGENT_BTC.maxSlPct + 0.1);
    const lv = intelligentBtcLevels('BUY', dec.entry!, dec.risk!);
    expect(lv.tp1).toBeCloseTo(dec.entry! + 1.5 * dec.risk!, 2);
    expect(lv.tp2).toBeCloseTo(dec.entry! + 4.0 * dec.risk!, 2);
  });

  it('fires SELL on H1 16-bar low breakdown when H4 is bearish', () => {
    const h4 = makeTrend(14400, 'down', 70, 65000, 150);
    const endTime = h4.at(-1)!.time + 14400;
    const h1 = makeTrend(3600, 'down', 80, 58000, 20).map((c, i, a) => ({ ...c, time: endTime - (a.length - i) * 3600 }));
    const last = h1[h1.length - 1]!;
    last.close = last.low - 300;
    last.low = last.close - 50;

    const dec = evaluateIntelligentBtc(h1, h4);
    expect(dec.action).toBe('SELL');
    expect(dec.stopLoss!).toBeGreaterThan(dec.entry!);
    expect(dec.tp2!).toBeLessThan(dec.tp1!);
  });

  it('returns WAIT when H4 opposes H1 breakout or when latest H1 bar is unconfirmed', () => {
    const h4Down = makeTrend(14400, 'down', 70, 65000, 150);
    const endTime = h4Down.at(-1)!.time + 14400;
    const h1Up = makeTrend(3600, 'up', 80, 56000, 20).map((c, i, a) => ({ ...c, time: endTime - (a.length - i) * 3600 }));
    expect(evaluateIntelligentBtc(h1Up, h4Down).action).toBe('WAIT');

    const h4Up = makeTrend(14400, 'up', 70, 50000, 150);
    const unconfirmed = [...h1Up.slice(0, -1), { ...h1Up.at(-1)!, isConfirmed: false }];
    expect(evaluateIntelligentBtc(unconfirmed, h4Up).action).toBe('WAIT');
  });

  it('fires BUY on H1 ICT FVG+ retest when H4 is bullish', () => {
    const h4 = makeTrend(14400, 'up', 70, 50000, 150);
    const endTime = h4.at(-1)!.time + 14400;
    const h1 = makeTrend(3600, 'up', 80, 56000, 20).map((c, i, a) => ({ ...c, time: endTime - (a.length - i) * 3600 }));
    // Create a clean bullish FVG at index 75 (c0=73, c1=74, c2=75)
    h1[73] = { ...h1[73]!, high: 57500, low: 57300, open: 57350, close: 57450 };
    h1[74] = { ...h1[74]!, open: 57450, high: 58300, low: 57440, close: 58200 };
    h1[75] = { ...h1[75]!, open: 58200, high: 58400, low: 57900, close: 58300 }; // gap: 57500..57900
    h1[76] = { ...h1[76]!, open: 58300, high: 58350, low: 58050, close: 58150 };
    h1[77] = { ...h1[77]!, open: 58150, high: 58250, low: 58000, close: 58100 };
    h1[78] = { ...h1[78]!, open: 58100, high: 58150, low: 57950, close: 58000 };
    // Latest closed H1 bar (index 79) dips into 57500..57900 and closes bullish above 57500
    h1[79] = { ...h1[79]!, open: 57850, high: 58200, low: 57650, close: 58100 };

    const dec = evaluateBtcH1Fvg(h1, h4);
    expect(dec.action).toBe('BUY');
    expect(dec.strategyId).toBe(BTC_H1_FVG.id);
    expect(dec.stopLoss!).toBeLessThan(dec.entry!);
    expect(dec.tp2!).toBeGreaterThan(dec.tp1!);
  });
});
