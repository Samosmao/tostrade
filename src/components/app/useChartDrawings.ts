'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { IChartApi, ISeriesApi, Logical, MouseEventParams } from 'lightweight-charts';
import type { Coordinates } from '@/lib/chart/CoordinateSystem';
import { drawingsForPane } from '@/lib/chart/ChartPersistence';
import { anchorAt, hitDrawing, makeDrawing, renderDrawings, requiredAnchors } from '@/lib/chart/DrawingEngine';
import type { ChartDrawing, DrawingAnchor, NonPointerDrawingTool } from '@/types/drawing';
import { TIMEFRAME_METADATA, type OHLCVCandle, type Timeframe } from '@/types/market';

/** 'CROSSHAIR' means no tool: the chart pans and zooms, and a click selects a drawing. */
export type DrawTool = 'CROSSHAIR' | 'TRENDLINE' | 'HORIZONTAL_LINE' | 'RAY' | 'RECTANGLE' | 'FIBONACCI' | 'LONG_POSITION' | 'SHORT_POSITION';

const BRAND = '#e9b949';

export interface ChartGuide { time: number; label: string; color: string }
const NO_GUIDES: ReadonlyArray<ChartGuide> = [];

/**
 * The drawing engine only needs a handful of conversions. Here they are answered by Lightweight Charts,
 * so drawings stay glued to the candles through pan, zoom and timeframe changes.
 * Times are real UTC seconds and prices are in the feed's own price space (the broker offset is added
 * only for display), so a drawing survives an offset change and looks the same on every device.
 */
function adapt(chart: IChartApi, series: ISeriesApi<'Candlestick'>, bars: readonly OHLCVCandle[], seconds: number, offset: number, right: number, bottom: number): Coordinates {
  const ts = chart.timeScale();
  const n = bars.length;
  const toLogical = (t: number) => {
    if (!n) return 0;
    const first = bars[0]!, last = bars[n - 1]!;
    if (t <= first.time) return (t - first.time) / seconds;
    if (t >= last.time) return n - 1 + (t - last.time) / seconds;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (bars[mid]!.time <= t) lo = mid; else hi = mid; }
    // Between two candles (a weekend gap on gold, or a drawing made on a finer timeframe): interpolate.
    return lo + (t - bars[lo]!.time) / Math.max(1, bars[hi]!.time - bars[lo]!.time);
  };
  const toTime = (l: number) => {
    if (!n) return NaN;
    if (l <= 0) return bars[0]!.time + l * seconds;
    if (l >= n - 1) return bars[n - 1]!.time + (l - (n - 1)) * seconds;
    const i = Math.floor(l);
    return bars[i]!.time + (l - i) * (bars[i + 1]!.time - bars[i]!.time);
  };
  const partial = {
    digits: 2, right, bottom,
    timeToX: (t: number) => ts.logicalToCoordinate(toLogical(t) as Logical) ?? NaN,
    xToTime: (x: number) => { const l = ts.coordinateToLogical(x); return l == null ? NaN : toTime(l); },
    price: {
      y: (p: number) => series.priceToCoordinate(p + offset) ?? NaN,
      value: (y: number) => { const v = series.coordinateToPrice(y); return v == null ? NaN : v - offset; },
    },
  };
  return partial as unknown as Coordinates;
}

/** The signed-in member's drawings for one market. `owner` keeps one member's cache away from the next person to sign in on this browser. */
function useUserDrawings(symbol: string, owner: string) {
  const client = useQueryClient();
  const key = useMemo(() => ['drawings', owner, symbol], [owner, symbol]);
  const [error, setError] = useState('');
  const query = useQuery<ChartDrawing[]>({
    queryKey: key,
    queryFn: async () => {
      const res = await fetch(`/api/drawings?symbol=${encodeURIComponent(symbol)}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return ((await res.json()) as { drawings: ChartDrawing[] }).drawings;
    },
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });

  // Each change shows at once and is rolled back if the server refuses it, so the chart never claims a save that did not happen.
  const send = useCallback(async (next: ChartDrawing[], request: () => Promise<Response>) => {
    const before = client.getQueryData<ChartDrawing[]>(key) ?? [];
    client.setQueryData<ChartDrawing[]>(key, next);
    setError('');
    try {
      const res = await request();
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? 'Could not save. Try again.');
      }
    } catch (err) {
      client.setQueryData<ChartDrawing[]>(key, before);
      setError(err instanceof Error && err.message !== 'Failed to fetch' ? err.message : 'Could not reach the server. The drawing was not saved.');
    }
  }, [client, key]);

  const save = useCallback((d: ChartDrawing) => {
    const now = client.getQueryData<ChartDrawing[]>(key) ?? [];
    return send(now.some((x) => x.id === d.id) ? now.map((x) => (x.id === d.id ? d : x)) : [...now, d],
      () => fetch('/api/drawings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ drawing: d }) }));
  }, [client, key, send]);
  const remove = useCallback((id: string) => send((client.getQueryData<ChartDrawing[]>(key) ?? []).filter((x) => x.id !== id),
    () => fetch(`/api/drawings?id=${encodeURIComponent(id)}`, { method: 'DELETE' })), [client, key, send]);
  const clear = useCallback(() => send([], () => fetch(`/api/drawings?symbol=${encodeURIComponent(symbol)}`, { method: 'DELETE' })), [send, symbol]);

  return { drawings: query.data, loadFailed: query.isError, error, save, remove, clear };
}

export function useChartDrawings(input: {
  host: RefObject<HTMLDivElement | null>;
  chart: RefObject<IChartApi | null>;
  series: RefObject<ISeriesApi<'Candlestick'> | null>;
  bars: readonly OHLCVCandle[];
  timeframe: Timeframe;
  symbol: string;
  /** Broker offset of this market, already applied to the candles on screen. */
  offset: number;
  owner: string;
  /** Vertical time markers painted under the drawings (scheduled news). Times are real UTC seconds. */
  guides?: ReadonlyArray<ChartGuide>;
}) {
  const { host, chart, series, bars, timeframe, symbol, offset, owner } = input;
  const guides = input.guides ?? NO_GUIDES;
  const store = useUserDrawings(symbol, owner);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [tool, setTool] = useState<DrawTool>('CROSSHAIR');
  const [selected, setSelected] = useState<string | null>(null);
  const [placed, setPlaced] = useState(0);
  const visible = useMemo(() => drawingsForPane(store.drawings ?? [], timeframe, symbol), [store.drawings, timeframe, symbol]);

  // What the animation frame and the chart's click handler read. Refs, so neither has to be re-subscribed on every tick.
  const live = useRef({ bars, timeframe, symbol, offset, visible, selected, tool, guides, stamp: 0, pending: [] as DrawingAnchor[], hover: null as DrawingAnchor | null });
  useEffect(() => {
    const l = live.current;
    Object.assign(l, { bars, timeframe, symbol, offset, visible, selected, tool, guides });
    l.stamp++;
  }, [bars, timeframe, symbol, offset, visible, selected, tool, guides]);

  const cancel = useCallback(() => {
    const l = live.current;
    l.pending = [];
    l.hover = null;
    l.stamp++;
    setPlaced(0);
  }, []);
  // A half-drawn line or a selection belongs to the market and timeframe it was started on.
  useEffect(() => { cancel(); setTool('CROSSHAIR'); setSelected(null); }, [symbol, timeframe, cancel]);

  const coordsNow = useCallback((): Coordinates | null => {
    const c = chart.current, s = series.current, h = host.current;
    if (!c || !s || !h) return null;
    const l = live.current;
    const right = Math.max(1, h.clientWidth - c.priceScale('right').width());
    const bottom = Math.max(1, h.clientHeight - c.timeScale().height());
    return adapt(c, s, l.bars, TIMEFRAME_METADATA[l.timeframe].seconds, l.offset, right, bottom);
  }, [chart, series, host]);

  // Repaint only when something that moves the drawings changed: size, scroll, zoom, price scale, data or the drawings themselves.
  useEffect(() => {
    let raf = 0;
    let signature = '';
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const cv = canvas.current, c = chart.current, s = series.current, h = host.current;
      if (!cv || !c || !s || !h) return;
      const l = live.current;
      const right = Math.max(1, h.clientWidth - c.priceScale('right').width());
      const bottom = Math.max(1, h.clientHeight - c.timeScale().height());
      const range = c.timeScale().getVisibleLogicalRange();
      const ref = l.bars.at(-1)?.close ?? 0;
      const next = [right, bottom, range?.from, range?.to, s.priceToCoordinate(ref), s.priceToCoordinate(ref * 1.01), l.stamp, l.bars.length, l.bars[0]?.time].join(':');
      if (next === signature) return;
      signature = next;
      const dpr = window.devicePixelRatio || 1;
      const w = Math.round(right * dpr), ht = Math.round(bottom * dpr);
      if (cv.width !== w || cv.height !== ht) { cv.width = w; cv.height = ht; cv.style.width = `${right}px`; cv.style.height = `${bottom}px`; }
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, right, bottom);
      if (!l.bars.length) return;
      const co = adapt(c, s, l.bars, TIMEFRAME_METADATA[l.timeframe].seconds, l.offset, right, bottom);
      // News lines first, so the member's own drawings stay on top of them.
      ctx.save();
      ctx.font = '10px ui-monospace, monospace';
      ctx.textBaseline = 'top';
      ctx.lineWidth = 1;
      let row = 0;
      for (const guide of l.guides) {
        const x = co.timeToX(guide.time);
        if (!Number.isFinite(x) || x < 0 || x > right) continue;
        ctx.strokeStyle = guide.color;
        ctx.fillStyle = guide.color;
        ctx.globalAlpha = 0.55;
        ctx.setLineDash([3, 4]);
        ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, 0); ctx.lineTo(Math.round(x) + 0.5, bottom); ctx.stroke();
        ctx.globalAlpha = 1;
        // Labels step down three rows so releases at the same minute do not print over each other.
        const width = ctx.measureText(guide.label).width;
        ctx.fillText(guide.label, Math.max(2, Math.min(x + 4, right - width - 2)), 4 + (row++ % 3) * 12);
      }
      ctx.restore();
      const list = [...l.visible];
      if (l.tool !== 'CROSSHAIR' && l.pending.length && l.hover) {
        const ghost = makeDrawing(l.tool as NonPointerDrawingTool, [...l.pending, l.hover], l.timeframe, l.symbol);
        list.push({ ...ghost, id: 'preview', style: { ...ghost.style, color: BRAND, fillColor: BRAND, lineStyle: 'dashed' } });
      }
      renderDrawings(ctx, co, list, l.selected);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [chart, series, host]);

  // With no tool chosen the chart keeps every gesture; a plain click on a drawing selects it.
  useEffect(() => {
    const c = chart.current;
    if (!c) return;
    const onClick = (param: MouseEventParams) => {
      const l = live.current;
      if (l.tool !== 'CROSSHAIR' || !param.point) return;
      const co = coordsNow();
      setSelected(co ? hitDrawing(l.visible, co, param.point, l.selected, 10)?.drawing.id ?? null : null);
    };
    c.subscribeClick(onClick);
    return () => { try { c.unsubscribeClick(onClick); } catch { /* the chart was already removed */ } };
  }, [chart, coordsNow]);

  const removeSelected = useCallback(() => {
    const id = live.current.selected;
    if (!id) return;
    setSelected(null);
    void store.remove(id);
  }, [store]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.key === 'Escape') { cancel(); setTool('CROSSHAIR'); setSelected(null); }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && live.current.selected) { e.preventDefault(); removeSelected(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cancel, removeSelected]);

  const anchorFrom = useCallback((e: ReactPointerEvent<HTMLCanvasElement> | ReactMouseEvent<HTMLCanvasElement>): DrawingAnchor | null => {
    const cv = canvas.current, co = coordsNow();
    if (!cv || !co) return null;
    const r = cv.getBoundingClientRect();
    const a = anchorAt(co, { x: e.clientX - r.left, y: e.clientY - r.top });
    return Number.isFinite(a.time) && Number.isFinite(a.price) ? a : null;
  }, [coordsNow]);

  const onPointerMove = useCallback((e: ReactPointerEvent<HTMLCanvasElement>) => {
    const l = live.current;
    if (l.tool === 'CROSSHAIR' || !l.pending.length) return;
    l.hover = anchorFrom(e);
    l.stamp++;
  }, [anchorFrom]);

  const onClick = useCallback((e: ReactMouseEvent<HTMLCanvasElement>) => {
    const l = live.current;
    if (l.tool === 'CROSSHAIR') return;
    const a = anchorFrom(e);
    if (!a) return;
    const first = l.pending[0];
    // A double tap on one spot would make a zero-length line.
    if (first && first.time === a.time && first.price === a.price) return;
    const points = [...l.pending, a];
    if (points.length < requiredAnchors(l.tool as NonPointerDrawingTool)) {
      l.pending = points;
      l.hover = a;
      l.stamp++;
      setPlaced(points.length);
      return;
    }
    const made = makeDrawing(l.tool as NonPointerDrawingTool, points, l.timeframe, l.symbol);
    // The engine's default ink was picked for a light chart; lines use the brand colour here. Long/short boxes keep their own.
    const drawing: ChartDrawing = made.style.color === '#996415' ? { ...made, style: { ...made.style, color: BRAND, fillColor: BRAND } } : made;
    cancel();
    setTool('CROSSHAIR');
    setSelected(drawing.id);
    void store.save(drawing);
  }, [anchorFrom, cancel, store]);

  const pick = useCallback((next: DrawTool) => {
    cancel();
    setSelected(null);
    setTool((current) => (current === next ? 'CROSSHAIR' : next));
  }, [cancel]);

  const clearAll = useCallback(() => { setSelected(null); void store.clear(); }, [store]);

  const hint = tool === 'CROSSHAIR' ? '' : requiredAnchors(tool as NonPointerDrawingTool) === 1 ? 'Tap the chart to place it.' : placed ? 'Now tap the second point.' : 'Tap the first point.';

  return {
    canvasRef: canvas,
    tool, pick, hint,
    selected, removeSelected, clearAll,
    count: store.drawings?.length ?? 0,
    error: store.error || (store.loadFailed ? 'Could not load your drawings.' : ''),
    canvasProps: { onPointerMove, onClick },
  };
}
