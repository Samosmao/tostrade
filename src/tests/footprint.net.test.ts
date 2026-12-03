import { describe, expect, it } from 'vitest';
import { buildFootprint, niceStep, rowSizeFor } from '@/lib/market/footprint';
import type { OHLCVCandle } from '@/types/market';

const candle = (time: number, open: number, high: number, low: number, close: number, volume: number) =>
  ({ time, open, high, low, close, volume }) as OHLCVCandle;

describe('volume footprint', () => {
  it('rounds row sizes to 1, 2 or 5', () => {
    expect(niceStep(0.37)).toBe(0.5);
    expect(niceStep(0.12)).toBe(0.1);
    expect(niceStep(23)).toBe(20);
    expect(niceStep(8)).toBe(10);
    expect(niceStep(0)).toBe(0.01);
  });

  it('picks a row size from the typical candle range', () => {
    const bars = [candle(0, 100, 106, 100, 103, 1), candle(900, 103, 109, 103, 105, 1), candle(1800, 105, 111, 105, 108, 1)];
    expect(rowSizeFor(bars, 12)).toBe(0.5);
  });

  it('keeps all the volume and splits it by candle direction', () => {
    const lower = [
      candle(0, 100, 102, 100, 102, 40), // up: buying, spread over 100..102
      candle(60, 102, 102, 101, 101, 10), // down: selling, 101..102
      candle(120, 101, 101, 101, 101, 5), // flat, close equal to last close: stays selling
      candle(900, 101, 103, 101, 103, 8), // next chart candle
    ];
    const bars = buildFootprint({ lower, parentTimes: [0, 900], parentSeconds: 900, rowSize: 1 });
    expect(bars).toHaveLength(2);
    const first = bars[0]!;
    expect(first.buy).toBe(40);
    expect(first.sell).toBe(15);
    expect(first.delta).toBe(25);
    expect(first.total).toBe(55);
    expect(first.rows.map((r) => r[0])).toEqual([101, 100]);
    // 100..101 got half the buying; 101..102 got the other half plus all the selling.
    expect(first.rows[1]).toEqual([100, 20, 0]);
    expect(first.rows[0]).toEqual([101, 20, 15]);
    expect(first.poc).toBe(101);
    expect(bars[1]!.time).toBe(900);
    expect(bars[1]!.buy).toBe(8);
  });

  it('ignores lower candles that fall in a gap between chart candles', () => {
    const lower = [candle(0, 1, 2, 1, 2, 5), candle(5000, 1, 2, 1, 2, 5)];
    const bars = buildFootprint({ lower, parentTimes: [0, 9000], parentSeconds: 900, rowSize: 1 });
    expect(bars).toHaveLength(1);
    expect(bars[0]!.total).toBe(5);
  });
});
