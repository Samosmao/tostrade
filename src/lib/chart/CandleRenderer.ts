import type { OHLCVCandle } from '@/types/market';
import type { ChartSeriesType } from '@/lib/store/useAppStore';
import type { Coordinates } from './CoordinateSystem';
import { line, type Palette } from './CanvasRenderer';

export function renderCandles(ctx: CanvasRenderingContext2D, c: Coordinates, p: Palette, bars: readonly OHLCVCandle[], type: ChartSeriesType, momentum?: Map<number, string | undefined>) {
  const body = Math.min(16, Math.max(1, (c.x(1) - c.x(0)) * 0.66));
  if (type === 'area' || type === 'line') {
    if (c.from >= c.until) return;
    ctx.strokeStyle = p.up;
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    for (let i = c.from; i < c.until; i++) {
      const x = c.x(i);
      const y = c.price.y(bars[i]!.close);
      if (i === c.from) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    if (type === 'area') {
      ctx.lineTo(c.x(c.until - 1), c.bottom);
      ctx.lineTo(c.x(c.from), c.bottom);
      ctx.closePath();
      ctx.fillStyle = p.up;
      ctx.globalAlpha = 0.11;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    return;
  }
  const stride = Math.max(1, Math.floor(1 / (c.x(1) - c.x(0))));
  for (let i = c.from; i < c.until; i += stride) {
    const first = bars[i]!;
    const end = Math.min(i + stride, c.until);
    const closeValue = bars[end - 1]!.close;
    let high = first.high;
    let low = first.low;
    for (let j = i + 1; j < end; j++) {
      high = Math.max(high, bars[j]!.high);
      low = Math.min(low, bars[j]!.low);
    }
    const x = c.x((i + end - 1) / 2);
    const open = c.price.y(first.open);
    const close = c.price.y(closeValue);
    ctx.lineWidth = 1;
    ctx.fillStyle = ctx.strokeStyle = momentum?.get(first.time) ?? (closeValue >= first.open ? p.up : p.down);
    line(ctx, x, c.price.y(high), x, c.price.y(low));
    if (type === 'bars') {
      line(ctx, x - body / 2, open, x, open);
      line(ctx, x, close, x + body / 2, close);
    } else {
      ctx.fillRect(x - body / 2, Math.min(open, close), body, Math.max(1, Math.abs(open - close)));
    }
  }
}
