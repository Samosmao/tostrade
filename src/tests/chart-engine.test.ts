import { describe, expect, it } from 'vitest';
import { timeScale } from '@/lib/chart/TimeScale';
import { priceScale } from '@/lib/chart/PriceScale';
import { coordinates } from '@/lib/chart/CoordinateSystem';
import { fitViewport, zoomViewport } from '@/lib/chart/ViewportController';
import { ChartInteractionController } from '@/lib/chart/ChartInteractionController';
import { anchorAt, hitDrawing, makeDrawing } from '@/lib/chart/DrawingEngine';
import { drawingsForPane } from '@/lib/chart/ChartPersistence';
import type { OHLCVCandle } from '@/types/market';

const bars = Array.from({ length: 6200 }, (_, i) => ({
  time: 1000 + i * 300 + (i > 4000 ? 172800 : 0),
  open: 100 + i / 1000, close: 101 + i / 1000, high: 102 + i / 1000, low: 99 + i / 1000,
})) as OHLCVCandle[];

describe('GoldVision coordinate engine', () => {
  it('round trips fractional times across market gaps and beyond the series', () => {
    const scale = timeScale(bars, 300);
    for (const index of [-3.7, 13.5, 4000.4, 6199.7, 6207]) expect(scale.index(scale.time(index))).toBeCloseTo(index, 8);
  });
  it('keeps the zoom anchor fixed and preserves invertible prices', () => {
    const before = { start: 2000, span: 300 };
    const after = zoomViewport(before, 0.45, .31, bars.length);
    expect(after.start + after.span * .31).toBeCloseTo(before.start + before.span * .31);
    const scale = priceScale(101, 101, 7, 360);
    expect(scale.value(scale.y(101))).toBeCloseTo(101, 9);
    expect(scale.ticks.length).toBeGreaterThan(0);
  });
  it('keeps candle windows bounded when zoomed into thousands of bars', () => {
    const c = coordinates(bars, 300, fitViewport(bars.length), 1400, 500);
    expect(c.until - c.from).toBeLessThan(120);
    const t = bars.at(-10)!.time;
    expect(c.xToTime(c.timeToX(t))).toBeCloseTo(t, 7);
  });
  it('pans on a single contact and zooms with two contacts', () => {
    const gesture = new ChartInteractionController();
    const before = { start: 2000, span: 200 };
    gesture.begin(1, { x: 300, y: 90 });
    const panned = gesture.move(1, { x: 400, y: 90 }, before, 1000, bars.length)!;
    expect(panned.start).toBe(1980);
    gesture.begin(2, { x: 600, y: 90 });
    const zoomed = gesture.move(2, { x: 700, y: 90 }, panned, 1000, bars.length)!;
    expect(zoomed.span).toBeLessThan(panned.span);
    gesture.end(1);
    expect(gesture.move(1, { x: 100, y: 90 }, zoomed, 1000, bars.length)).toBeNull();
  });
  it('projects and hits renderer-independent saved drawings across viewport changes', () => {
    const anchor = { time: bars[3000]!.time, price: 104 };
    const drawing = makeDrawing('HORIZONTAL_LINE', [anchor], 'M5');
    const other = { ...drawing, timeframeScope: ['H1' as const] };
    expect(drawingsForPane([drawing, other], 'M5')).toEqual([drawing]);
    for (const view of [{ start: 2900, span: 220 }, { start: 2970, span: 75 }]) {
      const c = coordinates(bars, 300, view, 1100, 430);
      const point = { x: c.timeToX(anchor.time), y: c.price.y(anchor.price) };
      expect(anchorAt(c, point)).toEqual(anchor);
      expect(hitDrawing([drawing], c, point, drawing.id)?.handle).toBe(0);
      expect(hitDrawing([{ ...drawing, hidden: true }], c, point, drawing.id)).toBeNull();
    }
  });
});

