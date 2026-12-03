import type { CalculatedIndicators, IndicatorConfig, TimeValuePoint } from '@/types/indicators';
import type { OHLCVCandle } from '@/types/market';
import {
  calculateADX, calculateATR, calculateBollingerBands, calculateEMA, calculateIchimoku,
  calculateMACD, calculateRSI, calculateSMA, calculateStochastic, calculateStochRSI, calculateSupertrend,
} from '@/lib/indicators/math';
import { detectSupportResistanceZones, detectSwingPointsAndStructureLabels } from '@/lib/indicators/structure';
import type { Coordinates } from './CoordinateSystem';
import { chartColor, line, type Palette } from './CanvasRenderer';
import { priceScale } from './PriceScale';
import { lowerBound } from './TimeScale';

type Trace = { points: TimeValuePoint[]; color: string; width: number; dash: number[]; histogram?: boolean };
type Level = { value: number; label?: string; color: string };
type Zone = { start: number; end: number; low: number; high: number; color: string };
type Marker = { time: number; price: number; label: string; color: string };
export type IndicatorScene = {
  traces: Trace[]; levels: Level[]; zones: Zone[]; markers: Marker[];
  oscillators: { id: string; name: string; traces: Trace[]; levels: Level[]; bounded: boolean }[];
};

function series<T extends { time: number }>(rows: T[], pick: (row: T) => number | null): TimeValuePoint[] {
  return rows.flatMap((row) => {
    const value = pick(row);
    return value === null || !Number.isFinite(value) ? [] : [{ time: row.time, value }];
  });
}

export function prepareIndicators(bars: OHLCVCandle[], data: CalculatedIndicators | undefined, configs: IndicatorConfig[]): IndicatorScene {
  const scene: IndicatorScene = { traces: [], levels: [], zones: [], markers: [], oscillators: [] };
  if (!data || !bars.length) return scene;

  for (const cfg of configs) {
    if (!cfg.enabled) continue;
    const p = (name: string, fallback: number) => {
      const value = cfg.params[name];
      return typeof value === 'number' && Number.isFinite(value) ? Math.min(500, Math.max(1, value)) : fallback;
    };
    const n = (name: string, fallback: number) => Math.round(p(name, fallback));
    const trace = (points: TimeValuePoint[], color = cfg.color, histogram = false): Trace => ({
      points, color, histogram, width: cfg.lineWidth,
      dash: cfg.lineStyle === 'dashed' ? [6, 4] : cfg.lineStyle === 'dotted' ? [2, 3] : [],
    });
    const levels = (items: (number | undefined)[]) => {
      for (const value of items) if (value !== undefined) scene.levels.push({ value, color: cfg.color });
    };
    const osc = (traces: Trace[], bounded = false, thresholds: number[] = []) => {
      scene.oscillators.push({
        id: cfg.id, name: cfg.name, traces, bounded,
        levels: thresholds.map((value) => ({ value, color: cfg.color })),
      });
    };
    switch (cfg.id) {
      case 'EMA_9': case 'EMA_21': case 'EMA_50': case 'EMA_100': case 'EMA_200':
        scene.traces.push(trace(calculateEMA(bars, n('period', Number(cfg.id.slice(4)))))); break;
      case 'SMA_20':
        scene.traces.push(trace(calculateSMA(bars, n('period', 20)))); break;
      case 'SUPERTREND':
        scene.traces.push(trace(calculateSupertrend(bars, n('period', 10), p('multiplier', 3)))); break;
      case 'ICHIMOKU': {
        const points = calculateIchimoku(bars, n('conversion', 9), n('base', 26), n('spanB', 52));
        scene.traces.push(trace(series(points, x => x.tenkanSen)), trace(series(points, x => x.kijunSen), cfg.secondaryColor));
        break;
      }
      case 'BOLLINGER_BANDS': {
        const bands = calculateBollingerBands(bars, n('period', 20), p('stdDev', 2));
        scene.traces.push(...(['upper','middle','lower'] as const).map(key => trace(series(bands, x => x[key]))));
        break;
      }
      case 'RSI': osc([trace(calculateRSI(bars, n('period', 14)))], true, [p('oversold', 30), p('overbought', 70)]); break;
      case 'ATR': osc([trace(calculateATR(bars, n('period', 14)))]); break;
      case 'ADX': osc([trace(series(calculateADX(bars, n('period', 14)), x => x.adx))], true); break;
      case 'MACD': {
        const rows = calculateMACD(bars, n('fast', 12), n('slow', 26), n('signal', 9));
        osc([trace(series(rows, x => x.histogram), '#8094a6', true), trace(series(rows, x => x.macd)), trace(series(rows, x => x.signal), cfg.secondaryColor)], false, [0]);
        break;
      }
      case 'STOCHASTIC': case 'STOCH_RSI': {
        const rows = cfg.id === 'STOCHASTIC'
          ? calculateStochastic(bars, n('kPeriod', 14), n('dPeriod', 3), n('smoothK', 3))
          : calculateStochRSI(bars, n('rsiPeriod', 14), n('stochPeriod', 14), n('smoothK', 3), n('smoothD', 3));
        osc([trace(series(rows, x => x.k)), trace(series(rows, x => x.d), cfg.secondaryColor)], true);
        break;
      }
      case 'VWAP': if (data.vwapAvailable) scene.traces.push(trace(data.vwap)); break;
      case 'PIVOT_POINTS': levels([data.pivotPoints?.pivot, data.pivotPoints?.r1, data.pivotPoints?.s1]); break;
      case 'PREV_DAY_HIGH_LOW': levels([data.prevDayLevels?.high, data.prevDayLevels?.low]); break;
      case 'SUPPORT_RESISTANCE': {
        const max = n('maxZones', 6);
        const zones = max <= data.supportResistance.length ? data.supportResistance : detectSupportResistanceZones(bars, data.swingPoints, data.summary.atr14 ?? 0);
        for (const zone of zones.slice(0, max)) scene.levels.push({ value: zone.level, label: zone.role === 'SUPPORT' ? 'SUP' : 'RES', color: cfg.color });
        break;
      }
      case 'SWING_POINTS': case 'MARKET_STRUCTURE_LABELS': {
        const lookback = n('lookback', 3);
        const points = lookback === 3 ? data.swingPoints : detectSwingPointsAndStructureLabels(bars, lookback);
        for (const x of points) scene.markers.push({ time: x.time, price: x.price, label: cfg.id === 'MARKET_STRUCTURE_LABELS' ? (x.structureLabel ?? '') : '•', color: cfg.color });
        break;
      }
      case 'BOS_CHOCH':
        for (const x of data.structureBreaks) scene.markers.push({ time: x.time, price: x.level, label: x.type, color: cfg.color });
        break;
      case 'FAIR_VALUE_GAP': case 'ORDER_BLOCKS':
        for (const x of cfg.id === 'FAIR_VALUE_GAP' ? data.fairValueGaps : data.orderBlocks) {
          if (!x.mitigated) scene.zones.push({ start: x.startTime, end: x.endTime, low: x.bottom, high: x.top, color: x.direction === 'BULLISH' ? cfg.color : cfg.secondaryColor ?? cfg.color });
        }
        break;
    }
  }
  return scene;
}

function inFrame(points: TimeValuePoint[], c: Coordinates) {
  const first = lowerBound(points, c.xToTime(0), (v) => v.time);
  const last = lowerBound(points, c.xToTime(c.right), (v) => v.time);
  return points.slice(Math.max(0, first - 1), last + 1);
}

function plotTrace(ctx: CanvasRenderingContext2D, c: Coordinates, p: Palette, trace: Trace, y: (value: number) => number) {
  const points = inFrame(trace.points, c);
  ctx.strokeStyle = ctx.fillStyle = chartColor(trace.color, p);
  ctx.lineWidth = trace.width;
  ctx.setLineDash(trace.dash);
  if (trace.histogram) {
    const w = Math.max(1, (c.x(1) - c.x(0)) * 0.65);
    for (const point of points) {
      const a = y(point.value), b = y(0);
      ctx.fillRect(c.timeToX(point.time) - w / 2, Math.min(a, b), w, Math.abs(a - b));
    }
  } else {
    ctx.beginPath();
    points.forEach((point, i) => {
      const x = c.timeToX(point.time);
      if (i === 0) ctx.moveTo(x, y(point.value));
      else ctx.lineTo(x, y(point.value));
    });
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.lineWidth = 1;
}

export function renderIndicators(ctx: CanvasRenderingContext2D, c: Coordinates, p: Palette, scene: IndicatorScene) {
  for (const zone of scene.zones) {
    const start = c.timeToX(zone.start), end = c.timeToX(zone.end);
    if (end < 0 || start > c.right) continue;
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = chartColor(zone.color, p);
    ctx.fillRect(start, c.price.y(zone.high), Math.max(1, end - start), c.price.y(zone.low) - c.price.y(zone.high));
    ctx.globalAlpha = 1;
  }
  for (const trace of scene.traces) plotTrace(ctx, c, p, trace, c.price.y);
  ctx.font = '10px ui-monospace, monospace';
  ctx.textBaseline = 'bottom';
  ctx.setLineDash([3, 5]);
  for (const level of scene.levels) {
    const y = c.price.y(level.value);
    ctx.strokeStyle = ctx.fillStyle = chartColor(level.color, p);
    line(ctx, 0, y, c.right, y);
    if (level.label) ctx.fillText(level.label, c.right - 28, y - 2);
  }
  ctx.setLineDash([]);
  for (const marker of scene.markers) {
    const x = c.timeToX(marker.time);
    if (x < 0 || x > c.right) continue;
    ctx.fillStyle = chartColor(marker.color, p);
    ctx.fillText(marker.label, x - 7, c.price.y(marker.price) - 3);
  }
}

export function renderOscillators(ctx: CanvasRenderingContext2D, c: Coordinates, p: Palette, scene: IndicatorScene, height: number) {
  ctx.fillStyle = p.background;
  ctx.fillRect(0, 0, c.width, height);
  const h = height / Math.max(scene.oscillators.length, 1);
  scene.oscillators.forEach((osc, i) => {
    const top = i * h;
    const values = osc.traces.flatMap(t => inFrame(t.points, c).map(v => v.value)).concat(osc.levels.map(l => l.value));
    const scale = priceScale(osc.bounded ? 0 : Math.min(...values, 0), osc.bounded ? 100 : Math.max(...values, 0), top + 20, top + h - 7);
    ctx.strokeStyle = p.grid;
    line(ctx, 0, top, c.width, top);
    line(ctx, c.right, top, c.right, top + h);
    ctx.font = '10px ui-monospace, monospace';
    ctx.fillStyle = p.text;
    ctx.textBaseline = 'middle';
    ctx.fillText(osc.name, 9, top + 11);
    for (const value of scale.ticks) {
      const y = scale.y(value);
      line(ctx, 0, y, c.right, y);
      ctx.fillText(value.toFixed(1), c.right + 4, y);
    }
    ctx.save();
    ctx.beginPath(); ctx.rect(0, top + 16, c.right, h - 16); ctx.clip();
    for (const level of osc.levels) {
      ctx.strokeStyle = chartColor(level.color, p);
      ctx.setLineDash([3, 5]);
      line(ctx, 0, scale.y(level.value), c.right, scale.y(level.value));
      ctx.setLineDash([]);
    }
    for (const trace of osc.traces) plotTrace(ctx, c, p, trace, scale.y);
    ctx.restore();
  });
}
