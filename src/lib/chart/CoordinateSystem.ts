import type { OHLCVCandle } from '@/types/market';
import { priceScale } from './PriceScale';
import { timeScale } from './TimeScale';
import type { Viewport } from './ViewportController';

export function coordinates(bars: readonly OHLCVCandle[], interval: number, view: Viewport, width: number, height: number, extra: readonly number[] = [], digits = 2) {
  const right = Math.max(1, width - (width < 500 ? 56 : 70));
  const bottom = Math.max(2, height - 25);
  const time = timeScale(bars, interval);
  const x = (index: number) => ((index - view.start) / view.span) * right;
  const index = (px: number) => view.start + (px / right) * view.span;
  const from = Math.max(0, Math.floor(view.start));
  const until = Math.min(bars.length, Math.ceil(view.start + view.span) + 1);
  const visible = bars.slice(from, until);
  let low = Infinity;
  let high = -Infinity;
  for (const bar of visible) { low = Math.min(low, bar.low); high = Math.max(high, bar.high); }
  for (const value of extra) if (Number.isFinite(value)) { low = Math.min(low, value); high = Math.max(high, value); }
  if (!Number.isFinite(low)) {
    const bar = bars[Math.min(Math.max(0, from), bars.length - 1)];
    low = bar?.low ?? 0;
    high = bar?.high ?? 1;
  }
  const price = priceScale(low, high, 7, bottom, 0.08, digits);
  return { digits, width, height, right, bottom, from, until, x, index, price, time,
    timeToX: (value: number) => x(time.index(value)),
    xToTime: (px: number) => time.time(index(px)),
  };
}

export type Coordinates = ReturnType<typeof coordinates>;
