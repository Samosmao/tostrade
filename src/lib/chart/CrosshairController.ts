import type { Coordinates } from './CoordinateSystem';
import { line, type Palette } from './CanvasRenderer';

export interface Crosshair { x: number; y: number }

export function renderCrosshair(ctx: CanvasRenderingContext2D, c: Coordinates, p: Palette, pointer: Crosshair | null) {
  if (!pointer || pointer.x < 0 || pointer.x > c.right || pointer.y < 0 || pointer.y > c.bottom) return;
  ctx.strokeStyle = p.text;
  ctx.setLineDash([4, 4]);
  line(ctx, pointer.x, 0, pointer.x, c.bottom);
  line(ctx, 0, pointer.y, c.right, pointer.y);
  ctx.setLineDash([]);
  ctx.fillStyle = p.ink;
  ctx.fillRect(c.right, pointer.y - 8, c.width - c.right, 16);
  ctx.fillStyle = p.background;
  ctx.font = '11px ui-monospace, monospace';
  ctx.textBaseline = 'middle';
  ctx.fillText(c.price.value(pointer.y).toFixed(c.digits), c.right + 4, pointer.y);
}
