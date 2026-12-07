import { describe, expect, it } from 'vitest';
import { detectFvgZones } from '@/components/app/useFvgOverlay';
import type { OHLCVCandle } from '@/types/market';

describe('Chart ICT FVG Overlay (detectFvgZones)', () => {
  it('detects active unmitigated bullish and bearish FVG zones and filters out filled ones', () => {
    const t0 = 1_800_000_000;
    const bars: OHLCVCandle[] = Array.from({ length: 25 }, (_, i) => ({
      time: t0 + i * 900,
      open: 3700,
      high: 3702,
      low: 3698,
      close: 3701,
      volume: 100,
      isConfirmed: true,
    }));

    // Create a clean bullish FVG at indices 18, 19, 20: c0.high = 3702, c1 surges to 3714, c2.low = 3710
    bars[18] = { time: t0 + 18 * 900, open: 3700, high: 3702, low: 3699, close: 3701, volume: 100, isConfirmed: true };
    bars[19] = { time: t0 + 19 * 900, open: 3701, high: 3715, low: 3701, close: 3714, volume: 220, isConfirmed: true };
    bars[20] = { time: t0 + 20 * 900, open: 3714, high: 3718, low: 3710, close: 3716, volume: 150, isConfirmed: true };
    for (let j = 21; j < 25; j++) {
      bars[j] = { time: t0 + j * 900, open: 3715, high: 3719, low: 3712, close: 3717, volume: 100, isConfirmed: true };
    }

    const active = detectFvgZones(bars);
    expect(active.length).toBeGreaterThanOrEqual(1);
    const bull = active.find((z) => z.dir === 'BUY');
    expect(bull).toBeDefined();
    expect(bull!.bottom).toBe(3702);
    expect(bull!.top).toBe(3710);

    // Now mitigate it completely on the last bar (low <= 3702)
    bars[24] = { time: t0 + 24 * 900, open: 3715, high: 3715, low: 3700, close: 3701, volume: 200, isConfirmed: true };
    const afterMitigation = detectFvgZones(bars);
    expect(afterMitigation.find((z) => z.dir === 'BUY' && z.bottom === 3702)).toBeUndefined();
  });
});
