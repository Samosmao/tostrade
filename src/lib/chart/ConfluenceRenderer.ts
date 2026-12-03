import type { ConfluenceConfig, ConfluencePoint } from '@/lib/indicators/confluence';
import type { Coordinates } from './CoordinateSystem';
import { line } from './CanvasRenderer';
export function renderConfluence(ctx: CanvasRenderingContext2D, c: Coordinates, points: ConfluencePoint[], settings: ConfluenceConfig) {
  if (!settings.enabled) return;
  ctx.save();
  for (const point of points) {
    const x = c.timeToX(point.time);
    if (x < 0 || x > c.right) continue;
    if (settings.zones) { ctx.fillStyle = point.regime === 'bullish' ? '#22c55e0c' : point.regime === 'bearish' ? '#ef44440c' : '#eab3080c'; ctx.fillRect(x, 0, Math.max(1,c.x(1)-c.x(0)), c.bottom); }

  }
  const latest=points.at(-1);
  if (latest && settings.lines) {
    ctx.font='10px ui-monospace';ctx.setLineDash([4,4]);
    for(const [name,value] of [['Daily OP',latest.dayOpen],['Session OP',latest.sessionOpen],['Prior midpoint',latest.midpoint],['Prior high',latest.previousHigh],['Prior low',latest.previousLow]] as const) {
      if(value===null)continue;const y=c.price.y(value);ctx.strokeStyle='#b99548';ctx.fillStyle='#b99548';line(ctx,0,y,c.right,y);ctx.fillText(name,8,y-4);
    }
  }
  if(latest && settings.zones && latest.stop!==null && latest.target2!==null && latest.entry!==null){
    const x=c.timeToX(latest.time), y=c.price.y(latest.entry);
    ctx.fillStyle='#ef444422';ctx.fillRect(x,Math.min(y,c.price.y(latest.stop)),c.right-x,Math.abs(y-c.price.y(latest.stop)));
    ctx.fillStyle='#22c55e22';ctx.fillRect(x,Math.min(y,c.price.y(latest.target2)),c.right-x,Math.abs(y-c.price.y(latest.target2)));
  }
  ctx.restore();
}
