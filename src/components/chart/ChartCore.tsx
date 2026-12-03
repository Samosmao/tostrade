'use client';

import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type Ref } from 'react';
import type { ChartDrawing, DrawingAnchor, NonPointerDrawingTool } from '@/types/drawing';
import type { CalculatedIndicators } from '@/types/indicators';
import type { OHLCVCandle, Timeframe } from '@/types/market';
import { TIMEFRAME_METADATA } from '@/types/market';
import type { TechnicalSignal } from '@/types/signal';
import { useAppStore, type ChartSeriesType } from '@/lib/store/useAppStore';
import { canvasContext, frame, palette, plotClip } from '@/lib/chart/CanvasRenderer';
import { computeConfluence, defaultConfluence } from '@/lib/indicators/confluence';
import { ConfluencePanel } from './ConfluencePanel';
import { layoutSignalLabels, hitSignalLabel, paintSignalLabels, advanceSignalWatermark } from '@/lib/chart/SignalLabels';
import type { ConfluencePoint } from '@/lib/indicators/confluence';
import { renderConfluence } from '@/lib/chart/ConfluenceRenderer';
import { renderCandles } from '@/lib/chart/CandleRenderer';
import { ChartInteractionController, type PointerPoint } from '@/lib/chart/ChartInteractionController';
import { drawingsForPane } from '@/lib/chart/ChartPersistence';
import { coordinates } from '@/lib/chart/CoordinateSystem';
import { renderCrosshair } from '@/lib/chart/CrosshairController';
import { anchorAt, hitDrawing, makeDrawing, renderDrawings, requiredAnchors } from '@/lib/chart/DrawingEngine';
import { prepareIndicators, renderIndicators, renderOscillators } from '@/lib/chart/IndicatorRenderer';
import { renderSignal, signalLevels } from '@/lib/chart/SignalOverlayRenderer';
import { fitViewport, panViewport, zoomViewport, type Viewport } from '@/lib/chart/ViewportController';

export interface ChartCoreHandle { fit: () => void; focus: (time: number) => void; screenshot: () => string | undefined }

interface Props {
  ref?: Ref<ChartCoreHandle>;
  symbol?: string;
  digits?: number;
  paneId: string;
  timeframe: Timeframe;
  bars: OHLCVCandle[];
  indicatorData?: CalculatedIndicators;
  dataStale?: boolean;
  chartType: ChartSeriesType;
  signal?: TechnicalSignal | null;
  height: number;
  compact: boolean;
  enableDrawings: boolean;
  onHover: (bar: OHLCVCandle | null) => void;
}

type Draft = { tool: NonPointerDrawingTool; points: DrawingAnchor[] };
type Drag = { id: number; drawing: ChartDrawing; anchor: DrawingAnchor; handle: number; preview: DrawingAnchor[] };

export function ChartCore({ ref, symbol = 'XAU/USD', digits = 2, paneId, timeframe, bars, indicatorData, dataStale = true, chartType, signal, height, compact, enableDrawings, onHover }: Props) {
  const [chartNow, setChartNow] = useState(() => Math.floor(Date.now()/1000));
  useEffect(() => { const timer = setInterval(() => setChartNow(Math.floor(Date.now()/1000)), 10000); return () => clearInterval(timer); }, []);
  const [confluenceSettings, setConfluenceSettings] = useState(defaultConfluence);
  const confluence = useMemo(() => computeConfluence(bars, TIMEFRAME_METADATA[timeframe].seconds, chartNow, confluenceSettings), [bars, timeframe, confluenceSettings, chartNow]);
  const momentumColors = useMemo(() => new Map(confluence.map(p => [p.time, p.momentum > 0 ? "#22c55e" : p.momentum < 0 ? "#ef4444" : undefined])), [confluence]);
  const [inspectedSignal,setInspectedSignal] = useState<ConfluencePoint|null>(null);
  const [alertsEnabled,setAlertsEnabled] = useState(false);
  const [notification,setNotification] = useState('');
  useEffect(()=>{
    const receive=(event:Event)=>setNotification((event as CustomEvent<string>).detail);
    window.addEventListener('goldvision-confirmed-signal',receive);
    return ()=>window.removeEventListener('goldvision-confirmed-signal',receive);
  },[]);
  const watermark=useRef<number|undefined>(undefined);
  const latestConfirmed=confluence.at(-1);
  const signalsAvailable=!dataStale && confluence.length>=31 && Boolean(latestConfirmed && chartNow-latestConfirmed.closeTime<=TIMEFRAME_METADATA[timeframe].staleThresholdSeconds);
  useEffect(()=>{
    const key='goldvision-signal-watermark-'+symbol+'-'+timeframe;
    try {
      const saved=localStorage.getItem(key);
      const stored=saved===null?undefined:Number(saved);
      const previous=watermark.current===undefined?stored:Math.max(watermark.current,stored??0);
      const result=advanceSignalWatermark(previous,latestConfirmed,chartNow,TIMEFRAME_METADATA[timeframe].seconds,alertsEnabled && signalsAvailable);
      watermark.current=result.watermark;
      localStorage.setItem(key,String(result.watermark));
      if(result.notify)window.dispatchEvent(new CustomEvent('goldvision-confirmed-signal',{detail:`${latestConfirmed!.action} ${symbol} ${timeframe} · ${new Date(latestConfirmed!.closeTime*1000).toISOString()}`}));
    } catch { /* Storage unavailable: suppress alerts to avoid duplicates. */ }
  },[latestConfirmed,chartNow,timeframe,symbol,alertsEnabled,signalsAvailable]);
  const host = useRef<HTMLDivElement>(null);
  const base = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const oscillators = useRef<HTMLCanvasElement>(null);
  const gesture = useRef<ChartInteractionController | null>(null);
  const drag = useRef<Drag | null>(null);
  const [size, setSize] = useState({ width: 0, height, ratio: 1 });
  const [viewport, setViewport] = useState<Viewport | null>(null);
  const [pointer, setPointer] = useState<PointerPoint | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [moving, setMoving] = useState<{ id: string; points: DrawingAnchor[] } | null>(null);

  const theme = useAppStore(s => s.theme);
  const configs = useAppStore(s => s.indicatorConfigs);
  const drawings = useAppStore(s => s.drawings);
  const tool = useAppStore(s => s.activeDrawingTool);
  const selected = useAppStore(s => s.selectedDrawingId);
  const sync = useAppStore(s => s.syncCrosshair);
  const syncState = useAppStore(s => s.crosshairSyncState);
  const actions = useAppStore.getState();
  const activeTool = enableDrawings ? tool : 'CROSSHAIR';
  const paneDrawings = useMemo(() => enableDrawings ? drawingsForPane(drawings, timeframe, symbol) : [], [drawings, timeframe, symbol, enableDrawings]);
  const scene = useMemo(() => prepareIndicators(bars, indicatorData, configs), [bars, indicatorData, configs]);
  const oscillatorHeight = compact ? 0 : scene.oscillators.length * 104;
  const view = viewport ?? fitViewport(bars.length);
  const colors = useMemo(() => palette(theme === 'dark'), [theme]);
  const interval = TIMEFRAME_METADATA[timeframe].seconds;
  const c = useMemo(() => coordinates(bars, interval, { start: view.start, span: view.span }, size.width, size.height, signalLevels(signal).map(level => level.value), digits), [bars, interval, view.start, view.span, size, signal, digits]);
  const signalLabels=useMemo(()=>signalsAvailable && confluenceSettings.enabled && confluenceSettings.diamonds ? layoutSignalLabels(confluence,bars,c):[],[signalsAvailable,confluenceSettings.enabled,confluenceSettings.diamonds,confluence,bars,c]);
  const peer = sync && syncState.sourcePaneId && syncState.sourcePaneId !== paneId && syncState.time !== null && syncState.price !== null
    ? { x: c.timeToX(syncState.time), y: c.price.y(syncState.price) }
    : null;
  const activePointer = pointer ?? peer;

  useLayoutEffect(() => {
    const node = host.current;
    if (!node) return;
    const measure = () => setSize({ width: node.clientWidth, height: node.clientHeight, ratio: window.devicePixelRatio });
    const observer = new ResizeObserver(measure);
    measure();
    observer.observe(node);
    window.addEventListener('resize', measure);
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); };
  }, []);

  useEffect(() => {
    const node = host.current;
    if (!node) return;
    const wheel = (e: WheelEvent) => {
      if (!bars.length || e.clientY - node.getBoundingClientRect().top > c.bottom) return;
      e.preventDefault();
      const factor = Math.exp(Math.max(-130, Math.min(130, e.deltaY * (e.deltaMode ? 12 : 1))) * 0.006);
      const x = Math.max(0, Math.min(1, (e.clientX - node.getBoundingClientRect().left) / c.right));
      setViewport(old => zoomViewport(old ?? fitViewport(bars.length), factor, x, bars.length));
    };
    node.addEventListener('wheel', wheel, { passive: false });
    return () => node.removeEventListener('wheel', wheel);
  }, [bars.length, c.right, c.bottom]);

  useLayoutEffect(() => {
    if (!base.current || !size.width) return;
    const ctx = canvasContext(base.current, c.width, c.height);
    if (!ctx) return;
    frame(ctx, c, colors, bars);
    ctx.save();
    plotClip(ctx, c);
    renderCandles(ctx, c, colors, bars, chartType, confluenceSettings.enabled && confluenceSettings.momentum ? momentumColors : undefined);
    renderIndicators(ctx, c, colors, scene);
    renderSignal(ctx, c, colors, signal);
    renderConfluence(ctx, c, confluence, {...confluenceSettings,zones:confluenceSettings.zones && signalsAvailable});
    paintSignalLabels(ctx,signalLabels,colors.dark);
    ctx.restore();
    const close = bars.at(-1)?.close;
    if (close !== undefined && c.price.y(close) > 8 && c.price.y(close) < c.bottom - 8) {
      const y = c.price.y(close);
      ctx.fillStyle = colors.up;
      ctx.fillRect(c.right, y - 8, c.width - c.right, 16);
      ctx.fillStyle = colors.dark ? colors.background : '#fff';
      ctx.font = '11px ui-monospace, monospace';
      ctx.textBaseline = 'middle';
      ctx.fillText(close.toFixed(digits), c.right + 4, y);
    }
  }, [bars, c, chartType, colors, scene, signal, size.width, confluence, confluenceSettings, momentumColors, signalLabels, signalsAvailable]);

  useLayoutEffect(() => {
    if (!overlay.current || !size.width) return;
    const ctx = canvasContext(overlay.current, c.width, c.height);
    if (!ctx) return;
    const visible = paneDrawings.map(d => moving?.id === d.id ? { ...d, points: moving.points } : d);
    if (draft?.tool === activeTool && pointer) {
      visible.push({
        id: 'preview', symbol, type: draft.tool,
        points: [...draft.points, anchorAt(c, pointer)], createdOnTimeframe: timeframe, timeframeScope: 'ALL',
        locked: true, hidden: false, createdAt: 0, updatedAt: 0,
        style: { color: colors.accent, lineStyle: 'dashed', lineWidth: 1, opacity: 0.13, fontSize: 11 },
      });
    }
    ctx.save(); plotClip(ctx, c); renderDrawings(ctx, c, visible, selected); ctx.restore();
    renderCrosshair(ctx, c, colors, activePointer);
  }, [activePointer, activeTool, c, colors, draft, moving, paneDrawings, pointer, selected, size.width, timeframe]);

  useLayoutEffect(() => {
    if (!oscillators.current || !oscillatorHeight || !size.width) return;
    const ctx = canvasContext(oscillators.current, c.width, oscillatorHeight);
    if (ctx) renderOscillators(ctx, c, colors, scene, oscillatorHeight);
  }, [c, colors, oscillatorHeight, scene, size.width]);

  useImperativeHandle(ref, () => ({
    fit: () => setViewport(fitViewport(bars.length, bars.length + 8)),
    focus: time => setViewport({ start: c.time.index(time) - view.span / 2, span: view.span }),
    screenshot: () => {
      const main = base.current;
      if (!main) return;
      const result = document.createElement('canvas');
      result.width = main.width;
      result.height = main.height + (oscillators.current?.height ?? 0);
      const ctx = result.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(main, 0, 0);
      if (overlay.current) ctx.drawImage(overlay.current, 0, 0);
      if (oscillators.current) ctx.drawImage(oscillators.current, 0, main.height);
      return result.toDataURL('image/png');
    },
  }), [bars.length, c, view.span]);

  const location = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const inPlot = (p: PointerPoint) => p.x >= 0 && p.x <= c.right && p.y >= 0 && p.y <= c.bottom;
  const hover = (p: PointerPoint) => {
    setPointer(p);
    const bar = inPlot(p) ? bars[Math.round(c.index(p.x))] ?? null : null;
    onHover(bar);
    if (sync && bar) actions.setCrosshairSyncState({ sourcePaneId: paneId, price: c.price.value(p.y), time: bar.time });
  };
  const finish = (e: PointerEvent<HTMLDivElement>, commit: boolean) => {
    gesture.current?.end(e.pointerId);
    const current = drag.current;
    if (current?.id === e.pointerId) {
      drag.current = null;
      setMoving(null);
      if (commit && current.preview !== current.drawing.points) void actions.updateDrawing(current.drawing.id, { points: current.preview });
    }
  };

  return <>
    {!compact && <div className="flex flex-wrap items-center gap-3 px-3 py-2 text-xs text-mute"><label className="flex items-center gap-2"><input className="accent-[rgb(var(--gv-brand))]" type="checkbox" checked={alertsEnabled} onChange={e=>{watermark.current=latestConfirmed?.closeTime;setAlertsEnabled(e.target.checked);}}/> New signal notifications</label><span role="status">{signalsAvailable ? notification : ''}</span>{!signalsAvailable && <span>Signals unavailable: stale or insufficient closed candles.</span>}</div>}
    {inspectedSignal && signalsAvailable && <section role="dialog" aria-label="Signal details" className="mx-3 rounded-xl border border-line bg-raised p-3 text-sm text-ink">
      <strong>{inspectedSignal.action} · {timeframe} · {new Date(inspectedSignal.closeTime*1000).toISOString()}</strong>
      <p>Entry {inspectedSignal.entry?.toFixed(digits)??'Unavailable'} · Stop Loss {inspectedSignal.stop?.toFixed(digits)??'Unavailable'} · Take Profit 1 {inspectedSignal.target1?.toFixed(digits)??'Unavailable'} · Take Profit 2 {inspectedSignal.target2?.toFixed(digits)??'Unavailable'}</p>
      <p>Risk/Reward {inspectedSignal.entry!==null && inspectedSignal.stop!==null && inspectedSignal.target2!==null && inspectedSignal.entry!==inspectedSignal.stop ? (Math.abs(inspectedSignal.target2-inspectedSignal.entry)/Math.abs(inspectedSignal.entry-inspectedSignal.stop)).toFixed(2):'Unavailable'}</p>
      <ul>{inspectedSignal.rules.map(rule=><li key={rule.name}>{rule.passed?'PASS':'FAIL'} {rule.name}</li>)}</ul><button onClick={()=>setInspectedSignal(null)}>Close signal details</button>
    </section>}
    {!compact && <ConfluencePanel settings={confluenceSettings} onChange={setConfluenceSettings} point={confluence.at(-1)}/>}
    <div
      ref={host}
      role="region"
      aria-label="Tos Trade Canvas chart. Use arrow keys to pan and plus or minus to zoom."
      tabIndex={0}
      data-testid="goldvision-chart"
      data-viewport-start={view.start.toFixed(3)}
      data-viewport-span={view.span.toFixed(3)}
      className="gv-chart-surface"
      style={{ height }}
      onPointerDown={e => {
        const p = location(e);
        if (!bars.length || e.button !== 0 || !inPlot(p)) return;
        const label=hitSignalLabel(signalLabels,p.x,p.y);
        if(label){setInspectedSignal(label.point);return;}
        e.currentTarget.focus({ preventScroll: true });
        if (activeTool !== 'CROSSHAIR') {
          const points = [...(draft?.tool === activeTool ? draft.points : []), anchorAt(c, p)];
          if (points.length === requiredAnchors(activeTool)) {
            const drawing = makeDrawing(activeTool, points, timeframe, symbol);
            void actions.addDrawing(drawing);
            setDraft(null);
          } else setDraft({ tool: activeTool, points });
          hover(p);
          return;
        }
        e.currentTarget.setPointerCapture(e.pointerId);
        const hit = hitDrawing(paneDrawings, c, p, selected, e.pointerType === 'touch' ? 12 : 7);
        if (hit) {
          actions.setSelectedDrawingId(hit.drawing.id);
          if (!hit.drawing.locked) drag.current = { id: e.pointerId, drawing: hit.drawing, anchor: anchorAt(c, p), handle: hit.handle, preview: hit.drawing.points };
          return;
        }
        actions.setSelectedDrawingId(null);
        gesture.current ??= new ChartInteractionController();
        gesture.current.begin(e.pointerId, p);
      }}
      onPointerMove={e => {
        const p = location(e);
        const movingDrawing = drag.current;
        if (movingDrawing?.id === e.pointerId) {
          const anchor = anchorAt(c, p);
          movingDrawing.preview = movingDrawing.drawing.points.map((pt, i) => movingDrawing.handle < 0
            ? { time: pt.time + anchor.time - movingDrawing.anchor.time, price: Math.max(10 ** -digits, Number((pt.price + anchor.price - movingDrawing.anchor.price).toFixed(digits))) }
            : i === movingDrawing.handle ? anchor : pt);
          setMoving({ id: movingDrawing.drawing.id, points: movingDrawing.preview });
        } else {
          const next = gesture.current?.move(e.pointerId, p, view, c.right, bars.length);
          if (next) setViewport(next);
        }
        hover(p);
      }}
      onPointerUp={e => finish(e,true)}
      onPointerCancel={e => finish(e,false)}
      onLostPointerCapture={e => finish(e,false)}
      onPointerLeave={() => { setPointer(null); onHover(null); if (sync && syncState.sourcePaneId === paneId) actions.setCrosshairSyncState({ sourcePaneId:null, time:null, price:null }); }}
      onKeyDown={e => {
        if (e.key === 'Escape') { setDraft(null); actions.setActiveDrawingTool('CROSSHAIR'); actions.setSelectedDrawingId(null); }
        else if (selected && ['Delete','Backspace'].includes(e.key) && paneDrawings.some(d => d.id === selected && !d.locked)) { e.preventDefault(); void actions.deleteDrawing(selected); }
        else if ((e.ctrlKey || e.metaKey) && ['z','y'].includes(e.key.toLowerCase())) { e.preventDefault(); void (e.shiftKey || e.key.toLowerCase() === 'y' ? actions.redoDrawing() : actions.undoDrawing()); }
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); setViewport(panViewport(view, e.key === 'ArrowLeft' ? .12 : -.12, bars.length)); }
        else if (e.key === '+' || e.key === '=' || e.key === '-') { e.preventDefault(); setViewport(zoomViewport(view, e.key === '-' ? 1.25 : .8, .5, bars.length)); }
        else if (e.key === 'Home') { e.preventDefault(); setViewport(null); }
      }}
    >
      <canvas ref={base} aria-hidden="true" />
      <canvas ref={overlay} aria-hidden="true" />
    </div>
    {oscillatorHeight > 0 && <div className="relative">
      <canvas aria-label="Synchronized oscillator panes" ref={oscillators} style={{ width: '100%', height: oscillatorHeight, display: 'block' }} />
      {activePointer && activePointer.x >= 0 && activePointer.x <= c.right && <div aria-hidden className="gv-osc-cursor" style={{ left: activePointer.x }} />}
    </div>}
  </>;
}
