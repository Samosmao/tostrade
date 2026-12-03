import type { Coordinates } from './CoordinateSystem';

export const palette = (dark: boolean) => dark
  ? { dark: true, background: '#101820', grid: '#202d39', text: '#9aabba', ink: '#edf3f8', up: '#43c6a0', down: '#fa7785', accent: '#f4bd62' }
  : { dark: false, background: '#fbfcfd', grid: '#e6ebef', text: '#526679', ink: '#172a3a', up: '#087f68', down: '#c14053', accent: '#986310' };

export type Palette = ReturnType<typeof palette>;

export function chartColor(color: string, p: Palette) {
  if (!p.dark || !/^#[a-f0-9]{6}$/i.test(color)) return color;
  const rgb = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
  const luma = rgb[0]! * .2126 + rgb[1]! * .7152 + rgb[2]! * .0722;
  if (luma >= 112) return color;
  const blend = (112 - luma) / (255 - luma);
  return 'rgb(' + rgb.map(channel => Math.round(channel + (255 - channel) * blend)).join(' ') + ')';
}

export function canvasContext(canvas: HTMLCanvasElement, width: number, height: number) {
  const ratio = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(width * ratio));
  const h = Math.max(1, Math.round(height * ratio));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx?.setTransform(w / Math.max(width, 1), 0, 0, h / Math.max(height, 1), 0, 0);
  ctx?.clearRect(0, 0, width, height);
  return ctx;
}

export function line(ctx: CanvasRenderingContext2D, x: number, y: number, endX: number, endY: number) {
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(endX, endY); ctx.stroke();
}

export function plotClip(ctx: CanvasRenderingContext2D, c: Coordinates) {
  ctx.beginPath(); ctx.rect(0, 0, c.right, c.bottom); ctx.clip();
}

export function frame(ctx: CanvasRenderingContext2D, c: Coordinates, p: Palette, bars: readonly { time: number }[]) {
  ctx.fillStyle = p.background;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = p.grid;
  ctx.fillStyle = p.text;
  ctx.font = '11px ui-monospace, monospace';
  ctx.textBaseline = 'middle';
  for (const price of c.price.ticks) {
    const y = c.price.y(price);
    line(ctx, 0, y, c.right, y);
    ctx.fillText(price.toFixed(c.digits), c.right + 6, y);
  }
  const step = Math.max(1, Math.ceil((c.until - c.from) / Math.max(2, Math.floor(c.right / 92))));
  for (let i = Math.ceil(c.from / step) * step; i < c.until; i += step) {
    const x = c.x(i);
    if (x < 10 || x > c.right - 18) continue;
    line(ctx, x, 0, x, c.bottom);
    const date = new Date(bars[i]!.time * 1000).toISOString();
    const intraday = c.xToTime(c.right) - c.xToTime(0) < 3 * 86400;
    const label = intraday
      ? (c.width > 540 ? date.slice(5, 10) + ' ' : '') + date.slice(11, 16)
      : date.slice(5, 10);
    ctx.fillText(label, Math.max(3, x - 17), c.bottom + 13);
  }
  line(ctx, c.right, 0, c.right, c.bottom);
  line(ctx, 0, c.bottom, c.width, c.bottom);
}
