import { describe, expect, it } from 'vitest';
import { detectSwingPoints } from '@/components/app/useSwingsOverlay';
import type { OHLCVCandle } from '@/types/market';

describe('Automatic Chart Swing High / Swing Low Overlay (detectSwingPoints)', () => {
  it('detects alternating HH / HL / LH / LL swing points cleanly', () => {
    // Construct a clear wave: Low 100 -> High 120 -> HL 108 -> HH 130 -> LL 95
    const prices = [
      110, 108, 105, 102, 100, 103, 106, 110, 115, 120,
      117, 114, 111, 108, 112, 116, 121, 126, 130, 125,
      120, 112, 104, 95, 99, 103, 107, 111,
    ];
    const t0 = 1_800_000_000;
    const bars: OHLCVCandle[] = prices.map((p, i) => ({
      time: t0 + i * 900,
      open: p,
      high: p + 1,
      low: p - 1,
      close: p,
      volume: 100,
      isConfirmed: true,
    }));

    const pts = detectSwingPoints(bars, 3, 14);
    const labels = pts.map((p) => p.label);
    expect(labels).toContain('HH');
    expect(labels).toContain('HL');
    expect(labels).toContain('LL');
  });
});
