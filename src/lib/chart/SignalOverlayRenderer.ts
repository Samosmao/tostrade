import type { TechnicalSignal } from '@/types/signal';
import { line, type Palette } from './CanvasRenderer';
import type { Coordinates } from './CoordinateSystem';

export function signalLevels(signal?: TechnicalSignal | null) {
  if (!signal || signal.direction === 'NO_TRADE') return [];
  return ([['Entry', signal.entry], ['SL', signal.stopLoss], ['TP1', signal.tp1], ['TP2', signal.tp2], ['TP3', signal.tp3]] as const)
    .flatMap(([label, value]) => value === null || !Number.isFinite(value) ? [] : [{ label, value }]);
}

export function renderSignal(ctx: CanvasRenderingContext2D, c: Coordinates, p: Palette, signal?: TechnicalSignal | null) {
  ctx.font = 'bold 10px ui-monospace, monospace';
  ctx.textBaseline = 'bottom';
  ctx.setLineDash([6, 4]);
  for (const { label, value } of signalLevels(signal)) {
    const y = c.price.y(value);
    ctx.strokeStyle = ctx.fillStyle = label === 'SL' ? p.down : label === 'Entry' ? p.accent : p.up;
    line(ctx, 0, y, c.right, y);
    ctx.fillText(label + ' ' + value.toFixed(c.digits), 8, y - 3);
  }
  ctx.setLineDash([]);
}
