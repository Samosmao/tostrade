import type { ChartDrawing, DrawingAnchor, NonPointerDrawingTool } from '@/types/drawing';
import type { Timeframe } from '@/types/market';
import { TIMEFRAME_METADATA } from '@/types/market';
import { line } from './CanvasRenderer';
import type { Coordinates } from './CoordinateSystem';

type Point = { x: number; y: number };
type Segment = [Point, Point];
type Fill = { a: Point; b: Point; color: string };
type Label = { x: number; y: number; text: string };
const point = (x: number, y: number) => ({ x, y });
const round = (n: number, digits = 8) => Number(n.toFixed(digits));
const between = (v: number, a: number, b: number) => v >= Math.min(a, b) && v <= Math.max(a, b);

export function requiredAnchors(tool: NonPointerDrawingTool) {
  return ['HORIZONTAL_LINE','VERTICAL_LINE','TEXT','LONG_POSITION','SHORT_POSITION'].includes(tool) ? 1 : 2;
}

export function anchorAt(c: Coordinates, p: Point): DrawingAnchor {
  return { time: Math.round(c.xToTime(p.x)), price: Math.max(10 ** -c.digits, round(c.price.value(p.y), c.digits)) };
}

export function makeDrawing(tool: NonPointerDrawingTool, anchors: DrawingAnchor[], timeframe: Timeframe, symbol = 'XAU/USD'): ChartDrawing {
  const now = Date.now();
  let color = '#996415';
  let label: string | undefined;
  let points = anchors;
  if (tool === 'LONG_POSITION' || tool === 'SHORT_POSITION') {
    const entry = anchors[0]!;
    const direction = tool === 'LONG_POSITION' ? 1 : -1;
    const end = entry.time + TIMEFRAME_METADATA[timeframe].seconds * 14;
    const risk = entry.price * 0.0025;
    points = [entry, { time: end, price: round(entry.price - risk * direction) }, { time: end, price: round(entry.price + 2.2 * risk * direction) }];
    color = direction > 0 ? '#087f68' : '#c14053';
    label = direction > 0 ? 'Long setup' : 'Short setup';
  } else if (tool === 'TEXT') label = 'Text annotation';
  else if (tool === 'FIBONACCI') color = '#8857bd';
  else if (tool === 'SR_ZONE') color = '#32799a';
  return {
    id: 'gv-' + crypto.randomUUID(), symbol, type: tool, points, label,
    timeframeScope: 'ALL', createdOnTimeframe: timeframe, locked: false, hidden: false, createdAt: now, updatedAt: now,
    style: { color, fillColor: color, lineWidth: 2, lineStyle: 'solid', opacity: 0.18, fontSize: 12 },
  };
}

function geometry(d: ChartDrawing, c: Coordinates) {
  const handles = d.points.map(a => point(c.timeToX(a.time), c.price.y(a.price)));
  const [a, b = a, tp] = handles;
  const segments: Segment[] = [];
  const fills: Fill[] = [];
  const labels: Label[] = [];
  if (!a || !b) return { handles, segments, fills, labels };
  const color = d.style.fillColor ?? d.style.color;
  const text = (at: Point, value: string) => labels.push({ x: at.x + 5, y: at.y - 4, text: value });
  const box = (p: Point, q: Point, fill: string) => {
    fills.push({ a: p, b: q, color: fill });
    const r = point(p.x, q.y), s = point(q.x, p.y);
    segments.push([p,r],[r,q],[q,s],[s,p]);
  };
  switch (d.type) {
    case 'HORIZONTAL_LINE': segments.push([point(0,a.y), point(c.right,a.y)]); break;
    case 'VERTICAL_LINE': segments.push([point(a.x,0), point(a.x,c.bottom)]); break;
    case 'TEXT': text(a, d.label || 'Text annotation'); break;
    case 'RECTANGLE': case 'SR_ZONE': case 'PRICE_RANGE':
      box(a,b,color);
      if (d.type === 'PRICE_RANGE') {
        const delta = d.points[1]!.price - d.points[0]!.price;
        text(point(Math.min(a.x,b.x),Math.min(a.y,b.y)), delta.toFixed(c.digits) + ' units · ' + (delta / d.points[0]!.price * 100).toFixed(2) + '%');
      }
      break;
    case 'RAY': {
      const dx = b.x - a.x, dy = b.y - a.y;
      const x = dx < 0 ? 0 : c.right;
      const end = Math.abs(dx) < 0.01 ? point(a.x, dy < 0 ? 0 : c.bottom) : point(x, a.y + (x - a.x) * dy / dx);
      segments.push([a,end]); break;
    }
    case 'FIBONACCI':
      for (const ratio of [0, .236, .382, .5, .618, .786, 1]) {
        const y = a.y + (b.y - a.y) * ratio;
        segments.push([point(a.x,y),point(b.x,y)]);
        text(point(Math.min(a.x,b.x), y), (ratio * 100).toFixed(1) + '%');
      }
      break;
    case 'LONG_POSITION': case 'SHORT_POSITION':
      if (tp) {
        box(a, b, '#c14053');
        box(a, tp, '#087f68');
        const risk = Math.abs(d.points[0]!.price - d.points[1]!.price);
        const reward = Math.abs(d.points[2]!.price - d.points[0]!.price);
        text(a, 'Entry · R:R ' + (risk ? (reward / risk).toFixed(2) : '—'));
        text(b, 'SL'); text(tp, 'TP');
      }
      break;
    case 'ARROW': {
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      segments.push([a,b]);
      for (const off of [-0.48,0.48]) segments.push([b,point(b.x - 11 * Math.cos(angle + off), b.y - 11 * Math.sin(angle + off))]);
      break;
    }
    case 'TRENDLINE': segments.push([a,b]); break;
  }
  if (d.label && !['TEXT','LONG_POSITION','SHORT_POSITION'].includes(d.type)) text(a,d.label);
  return { handles, segments, fills, labels };
}

function nearSegment(p: Point, a: Point, b: Point, tolerance: number) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const ratio = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - ratio * dx, p.y - a.y - ratio * dy) <= tolerance;
}

export function hitDrawing(drawings: ChartDrawing[], c: Coordinates, p: Point, selected: string | null, tolerance = 7) {
  for (const drawing of [...drawings].reverse()) {
    if (drawing.hidden) continue;
    const g = geometry(drawing,c);
    const handle = drawing.id === selected && !drawing.locked ? g.handles.findIndex(h => Math.hypot(p.x-h.x,p.y-h.y) <= tolerance) : -1;
    if (handle >= 0) return { drawing, handle };
    if (g.segments.some(([a,b]) => nearSegment(p,a,b,tolerance))
      || g.labels.some(l => between(p.x,l.x-4,l.x+l.text.length*drawing.style.fontSize*.7) && between(p.y,l.y-17,l.y+7))
      || g.fills.some(f => between(p.x,f.a.x,f.b.x) && between(p.y,f.a.y,f.b.y))) return { drawing, handle: -1 };
  }
  return null;
}

export function renderDrawings(ctx: CanvasRenderingContext2D, c: Coordinates, drawings: ChartDrawing[], selected: string | null) {
  for (const drawing of drawings) {
    if (drawing.hidden) continue;
    const g = geometry(drawing, c);
    ctx.lineWidth = drawing.style.lineWidth;
    ctx.setLineDash(drawing.style.lineStyle === 'dashed' ? [7,4] : drawing.style.lineStyle === 'dotted' ? [2,3] : []);
    ctx.strokeStyle = drawing.style.color;
    for (const f of g.fills) {
      ctx.globalAlpha = drawing.style.opacity;
      ctx.fillStyle = f.color;
      ctx.fillRect(Math.min(f.a.x,f.b.x),Math.min(f.a.y,f.b.y),Math.abs(f.a.x-f.b.x),Math.abs(f.a.y-f.b.y));
    }
    ctx.globalAlpha = 1;
    for (const [a,b] of g.segments) line(ctx,a.x,a.y,b.x,b.y);
    ctx.fillStyle = drawing.style.color;
    ctx.font = drawing.style.fontSize + 'px ui-monospace, monospace';
    ctx.textBaseline = 'bottom';
    for (const label of g.labels) ctx.fillText(label.text,label.x,label.y);
    if (drawing.id === selected && !drawing.locked) {
      ctx.setLineDash([]);
      for (const handle of g.handles) {
        ctx.beginPath(); ctx.arc(handle.x,handle.y,4.5,0,Math.PI*2);
        ctx.fillStyle = '#fbfcfd'; ctx.fill(); ctx.stroke();
      }
    }
  }
  ctx.setLineDash([]);
}
