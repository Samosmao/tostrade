'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlignJustify, Footprints, Layers, Bell, BellOff, Eraser, Minus, MousePointer2, MoveUpRight, Newspaper, Slash, Square, Trash2, TrendingDown, TrendingUp } from 'lucide-react';
import { computeConfluence } from '@/lib/indicators/confluence';
import { TIMEFRAME_METADATA } from '@/types/market';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type ISeriesMarkersPluginApi,
  type Time,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import { useAuth } from '@/components/auth/LoginGate';
import { useMarketCandles } from '@/lib/hooks/useMarketData';
import { symbolCode, toDeskSymbol } from '@/lib/market/symbols';
import { useAppStore } from '@/lib/store/useAppStore';
import { offsetFor, useBrokerOffset } from '@/lib/store/useBrokerOffset';
import type { OHLCVCandle, Timeframe } from '@/types/market';
import type { TechnicalSignal } from '@/types/signal';
import { cambodiaTime } from '@/lib/news/newsService';
import { untilLabel, useNews } from './NewsView';
import { useChartDrawings, type ChartGuide, type DrawTool } from './useChartDrawings';
import { FOOTPRINT_NUMBERS_SPACING, useFootprint } from './useFootprint';
import { useFvgOverlay } from './useFvgOverlay';
import { useSwingsOverlay } from './useSwingsOverlay';

export const CLEAN_TIMEFRAMES: Timeframe[] = ['M1', 'M5', 'M15', 'H1', 'H4', 'D1'];

const UP = '#22c55e';
const DOWN = '#ef4444';
const VOL_UP = 'rgba(34,197,94,0.42)';
const VOL_DOWN = 'rgba(239,68,68,0.42)';
const MUTE = '#8a9099';
const LINE = 'rgba(34,38,44,0.6)';

// Lightweight Charts renders in UTC. The desk runs on Cambodia time (UTC+7, no daylight saving), so the axis is
// shifted by seven hours for every viewer, whatever their device clock says.
const tzShift = () => 7 * 3600;

function ema(bars: OHLCVCandle[], period: number) {
  const k = 2 / (period + 1);
  const out: { time: UTCTimestamp; value: number }[] = [];
  let prev: number | null = null;
  bars.forEach((b, i) => {
    prev = prev === null ? b.close : b.close * k + prev * (1 - k);
    if (i >= period - 1) out.push({ time: (b.time + tzShift()) as UTCTimestamp, value: prev });
  });
  return out;
}

const volumeBar = (b: OHLCVCandle, shift: number) => ({ time: (b.time + shift) as UTCTimestamp, value: b.volume ?? 0, color: b.close >= b.open ? VOL_UP : VOL_DOWN });

function compact(v: number) {
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return v.toFixed(v < 10 ? 2 : 0);
}

const ALERT_KEY = 'goldvision_alerts_v1';
const NEWS_KEY = 'goldvision_chart_news_v1';
const FOOTPRINT_KEY = 'goldvision_chart_footprint_v1';
const FVG_KEY = 'gv:fvg';
const COOLDOWN_BARS = 8;

type Mark = { time: number; closeTime: number; action: 'BUY' | 'SELL'; price: number };

/** One arrow per fresh setup: first closed bar where all confluence rules agree, with a cooldown per direction. */
function buySellMarks(bars: OHLCVCandle[], timeframe: Timeframe): Mark[] {
  const seconds = TIMEFRAME_METADATA[timeframe].seconds;
  const points = computeConfluence(bars, seconds, Math.floor(Date.now() / 1000));
  const out: Mark[] = [];
  const lastIndex: Record<string, number> = { BUY: -1e9, SELL: -1e9 };
  let prev = 'WAIT';
  points.forEach((p, i) => {
    if (p.action !== 'WAIT' && p.action !== prev && i - lastIndex[p.action]! >= COOLDOWN_BARS) {
      out.push({ time: p.time, closeTime: p.closeTime, action: p.action as 'BUY' | 'SELL', price: p.entry ?? 0 });
      lastIndex[p.action] = i;
    }
    prev = p.action;
  });
  return out;
}

function beep(up: boolean) {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = up ? 880 : 440;
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.6);
    osc.onended = () => void ctx.close();
  } catch { /* audio blocked */ }
}

const DRAW_TOOLS: Array<{ id: DrawTool; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'CROSSHAIR', label: 'Move', icon: MousePointer2 },
  { id: 'TRENDLINE', label: 'Trend line', icon: Slash },
  { id: 'HORIZONTAL_LINE', label: 'Horizontal line', icon: Minus },
  { id: 'RAY', label: 'Ray', icon: MoveUpRight },
  { id: 'RECTANGLE', label: 'Zone', icon: Square },
  { id: 'FIBONACCI', label: 'Fibonacci', icon: AlignJustify },
  { id: 'LONG_POSITION', label: 'Long plan', icon: TrendingUp },
  { id: 'SHORT_POSITION', label: 'Short plan', icon: TrendingDown },
];

export function CleanChart({
  timeframe,
  onTimeframeChange,
  signal,
  height = 480,
  fill = false,
}: {
  timeframe: Timeframe;
  onTimeframeChange: (tf: Timeframe) => void;
  signal: TechnicalSignal | null;
  height?: number;
  /** Take all the height the parent gives (the parent must have a height); `height` is then ignored. */
  fill?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const candles = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volume = useRef<ISeriesApi<'Histogram'> | null>(null);
  const fast = useRef<ISeriesApi<'Line'> | null>(null);
  const slow = useRef<ISeriesApi<'Line'> | null>(null);
  const lines = useRef<IPriceLine[]>([]);
  const markers = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const alerted = useRef<{ key: string; closeTime: number }>({ key: '', closeTime: 0 });
  const [alerts, setAlerts] = useState(false);
  const [toast, setToast] = useState<Mark | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [showNews, setShowNews] = useState(true);
  const [footprint, setFootprint] = useState(false);
  const [showFvg, setShowFvg] = useState(true);
  const spacingBefore = useRef<number | null>(null);
  useEffect(() => { try { setFootprint(localStorage.getItem(FOOTPRINT_KEY) === '1'); } catch { /* ignore */ } }, []);
  useEffect(() => { try { setShowNews(localStorage.getItem(NEWS_KEY) !== '0'); } catch { /* ignore */ } }, []);
  useEffect(() => { try { setShowFvg(localStorage.getItem(FVG_KEY) !== '0'); } catch { /* ignore */ } }, []);
  const { data: news } = useNews();
  // High-impact US releases as vertical lines: the ones that move gold and, less so, bitcoin.
  const guides = useMemo<ChartGuide[]>(() => (showNews ? (news?.events ?? []).filter((e) => e.impact === 'High' && e.currency === 'USD')
    .map((e) => ({ time: e.time, color: '#ef4444', label: `${cambodiaTime(e.time)} ${e.title.length > 22 ? e.title.slice(0, 21) + '…' : e.title}` })) : []), [news?.events, showNews]);
  const nowSec = Math.floor(Date.now() / 1000);
  const nextNews = (news?.events ?? []).find((e) => e.impact === 'High' && e.currency === 'USD' && e.time > nowSec);
  useEffect(() => { try { setAlerts(localStorage.getItem(ALERT_KEY) === '1'); } catch { /* ignore */ } }, []);
  const loadedKey = useRef('');
  const { data, isLoading, isError } = useMarketCandles({ timeframe });
  const bars = useMemo(() => data?.candles ?? [], [data?.candles]);
  // The market chosen on the terminal, not the one the last response happened to carry: drawings must never land on the wrong market.
  const symbol = toDeskSymbol(useAppStore((st) => st.activeSymbol));
  const offset = useBrokerOffset((s) => offsetFor(s.all, symbol, data?.provider));
  const { user } = useAuth();

  // Create once.
  useEffect(() => {
    if (!host.current) return;
    const c = createChart(host.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: MUTE, fontFamily: 'var(--font-inter), Inter, sans-serif', fontSize: 11, attributionLogo: true },
      grid: { vertLines: { color: LINE }, horzLines: { color: LINE } },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { color: '#3a3f47', labelBackgroundColor: '#22262c' }, horzLine: { color: '#3a3f47', labelBackgroundColor: '#22262c' } },
      // Candles keep the upper part of the pane; the bottom fifth belongs to volume.
      rightPriceScale: { borderColor: LINE, scaleMargins: { top: 0.1, bottom: 0.24 } },
      timeScale: { borderColor: LINE, timeVisible: true, secondsVisible: false, rightOffset: 6 },
    });
    // Volume first, so candles and lines are painted over it.
    volume.current = c.addSeries(HistogramSeries, { priceScaleId: 'volume', priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false });
    c.priceScale('volume').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    candles.current = c.addSeries(CandlestickSeries, {
      upColor: UP, downColor: DOWN, borderUpColor: UP, borderDownColor: DOWN, wickUpColor: UP, wickDownColor: DOWN,
      priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
    });
    fast.current = c.addSeries(LineSeries, { color: 'rgba(233,185,73,0.85)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    slow.current = c.addSeries(LineSeries, { color: 'rgba(138,144,153,0.7)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    markers.current = createSeriesMarkers(candles.current, []);
    chart.current = c;
    return () => {
      c.remove();
      chart.current = null;
      candles.current = null;
      volume.current = null;
      fast.current = null;
      slow.current = null;
      lines.current = [];
      markers.current = null;
      loadedKey.current = '';
    };
  }, []);

  // After the chart exists: the member's own drawings, painted on a canvas over the candles.
  const draw = useChartDrawings({ host, chart, series: candles, bars, timeframe, symbol, offset, owner: user?.email ?? user?.username ?? 'member', guides });
  // ICT Fair Value Gap (FVG) zones painted under footprint & drawings.
  const fvg = useFvgOverlay({ host, chart, series: candles, bars, offset, enabled: showFvg });
  // Automatic structural Swing High / Swing Low labels (HH/HL/LH/LL), always on.
  const swings = useSwingsOverlay({ host, chart, series: candles, bars, offset });
  // Footprint: buy and sell volume per price row, painted on its own canvas under the drawings.
  const fp = useFootprint({ host, chart, series: candles, bars, timeframe, symbol, offset, provider: data?.provider, enabled: footprint });
  // Numbers only fit beside a wide candle, so turning the footprint on zooms in and turning it off zooms back.
  useEffect(() => {
    const ts = chart.current?.timeScale();
    if (!ts) return;
    if (footprint && fp.supported) {
      if (spacingBefore.current === null) spacingBefore.current = ts.options().barSpacing;
      if (ts.options().barSpacing < FOOTPRINT_NUMBERS_SPACING) {
        ts.applyOptions({ barSpacing: (host.current?.clientWidth ?? 0) >= 700 ? 92 : 64 });
        ts.scrollToRealTime();
      }
    } else if (spacingBefore.current !== null) {
      ts.applyOptions({ barSpacing: spacingBefore.current });
      ts.scrollToRealTime();
      spacingBefore.current = null;
    }
  }, [footprint, fp.supported, timeframe, symbol]);
  const toggleFootprint = () => {
    const next = !footprint;
    setFootprint(next);
    try { localStorage.setItem(FOOTPRINT_KEY, next ? '1' : '0'); } catch { /* ignore */ }
  };
  const toggleFvg = () => {
    const next = !showFvg;
    setShowFvg(next);
    try { localStorage.setItem(FVG_KEY, next ? '1' : '0'); } catch { /* ignore */ }
  };
  const footprintNote = !footprint ? '' : !fp.supported ? 'Footprint needs M5 or higher'
    : fp.isError ? 'Footprint data unavailable. Retrying...'
    : fp.isLoading ? 'Loading footprint...'
    : fp.mode === 'zoom' ? 'Zoom in to see the footprint'
    : `Sell x Buy from ${fp.lower} candles${fp.rowSize ? ` · row ${fp.rowSize}` : ''}${fp.volumeKind === 'tick' ? ' · tick volume' : ''}${fp.mode === 'bars' ? ' · zoom in for numbers' : ''}`;
  useEffect(() => { if (!confirmClear) return; const t = setTimeout(() => setConfirmClear(false), 4000); return () => clearTimeout(t); }, [confirmClear]);

  // Feed data: full load when the series changes, single-bar update on each tick.
  useEffect(() => {
    const s = candles.current;
    if (!s || bars.length === 0) return;
    const shift = tzShift();
    const key = (data?.symbol ?? '') + ':' + timeframe + ':' + bars[0]!.time;
    const last = bars.at(-1)!;
    if (loadedKey.current !== key) {
      s.setData(bars.map((b) => ({ time: (b.time + shift) as UTCTimestamp, open: b.open, high: b.high, low: b.low, close: b.close })));
      volume.current?.setData(bars.map((b) => volumeBar(b, shift)));
      chart.current?.timeScale().scrollToRealTime();
      loadedKey.current = key;
    } else {
      s.update({ time: (last.time + shift) as UTCTimestamp, open: last.open, high: last.high, low: last.low, close: last.close });
      volume.current?.update(volumeBar(last, shift));
    }
    fast.current?.setData(ema(bars, 21));
    slow.current?.setData(ema(bars, 50));
  }, [bars, timeframe]);

  // BUY / SELL arrows from closed candles only (never repaint), plus optional alert on a new one.
  const confirmedKey = (data?.symbol ?? '') + ':' + timeframe + ':' + (bars[0]?.time ?? 0) + ':' + bars.filter((b) => b.isConfirmed).length;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const marks = useMemo(() => buySellMarks(bars, timeframe), [confirmedKey]);
  useEffect(() => {
    const shift = tzShift();
    markers.current?.setMarkers(marks.map((m) => ({
      time: (m.time + shift) as UTCTimestamp,
      position: m.action === 'BUY' ? 'belowBar' as const : 'aboveBar' as const,
      shape: m.action === 'BUY' ? 'arrowUp' as const : 'arrowDown' as const,
      color: m.action === 'BUY' ? UP : DOWN,
      text: m.action,
    })));
    const latest = marks.at(-1);
    const key = (data?.symbol ?? '') + ':' + timeframe + ':' + (bars[0]?.time ?? 0);
    if (alerted.current.key !== key) { alerted.current = { key, closeTime: latest?.closeTime ?? 0 }; return; }
    if (!latest || latest.closeTime <= alerted.current.closeTime) return;
    alerted.current.closeTime = latest.closeTime;
    if (!alerts) return;
    setToast(latest);
    beep(latest.action === 'BUY');
    try {
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        new Notification(`${symbolCode(data?.symbol)} ${latest.action} · ${timeframe}`, { body: `Indicator alert at ${latest.price.toFixed(2)}. Not financial advice.`, tag: 'gv-alert' });
      }
    } catch { /* notifications unsupported */ }
  }, [marks, alerts, timeframe, bars]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 15000); return () => clearTimeout(t); }, [toast]);

  const toggleAlerts = () => {
    const next = !alerts;
    setAlerts(next);
    try { localStorage.setItem(ALERT_KEY, next ? '1' : '0'); } catch { /* ignore */ }
    if (next) {
      beep(true); // also unlocks audio on mobile
      try { if (typeof Notification !== 'undefined' && Notification.permission === 'default') void Notification.requestPermission(); } catch { /* ignore */ }
    }
  };

  // Signal levels as labelled price lines.
  useEffect(() => {
    const s = candles.current;
    if (!s) return;
    lines.current.forEach((l) => s.removePriceLine(l));
    lines.current = [];
    if (!signal || signal.direction === 'NO_TRADE' || signal.timeframe !== timeframe) return;
    const add = (price: number | null, title: string, color: string, style = LineStyle.Dashed) => {
      if (price == null) return;
      lines.current.push(s.createPriceLine({ price, title, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true }));
    };
    add(signal.entry, 'Entry', '#e9b949', LineStyle.Solid);
    add(signal.stopLoss, 'SL', DOWN);
    add(signal.tp1, 'TP1', UP);
    add(signal.tp2, 'TP2', UP);
  }, [signal, timeframe, bars.length]);

  const lastBar = bars.at(-1);
  const drawing = draw.tool !== 'CROSSHAIR';

  return (
    <div className={fill ? 'flex min-h-0 flex-1 flex-col' : undefined}>
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-3 py-2">
        <div role="group" aria-label="Timeframe" className="flex gap-1">
          {CLEAN_TIMEFRAMES.map((tf) => (
            <button key={tf} type="button" onClick={() => onTimeframeChange(tf)} aria-pressed={timeframe === tf}
              className={`gv-num rounded-md px-2.5 py-1 text-xs font-medium transition ${timeframe === tf ? 'bg-brand/15 text-brand' : 'text-mute hover:text-ink'}`}>
              {tf}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-4 text-[11px] text-mute">
          <button type="button" onClick={toggleAlerts} aria-pressed={alerts} title="Sound and notification when a new BUY or SELL arrow appears"
            className={`flex items-center gap-1.5 rounded-md px-2 py-1 font-medium ${alerts ? 'bg-brand/15 text-brand' : 'text-mute hover:text-ink'}`}>
            {alerts ? <Bell className="h-3.5 w-3.5" /> : <BellOff className="h-3.5 w-3.5" />} Alerts {alerts ? 'on' : 'off'}
          </button>
          <button type="button" onClick={() => { const next = !showNews; setShowNews(next); try { localStorage.setItem(NEWS_KEY, next ? '1' : '0'); } catch { /* ignore */ } }} aria-pressed={showNews} title="Show high-impact US news releases as lines on the chart"
            className={`flex items-center gap-1.5 rounded-md px-2 py-1 font-medium ${showNews ? 'bg-brand/15 text-brand' : 'text-mute hover:text-ink'}`}>
            <Newspaper className="h-3.5 w-3.5" /> News
          </button>
          <span className="hidden lg:inline" title="Chart times are Cambodia time">UTC+7</span>
          <span className="hidden items-center gap-4 sm:flex">
          <span className="flex items-center gap-1.5"><span className="h-0.5 w-3 rounded bg-brand" />EMA 21</span>
          <span className="flex items-center gap-1.5"><span className="h-0.5 w-3 rounded bg-mute" />EMA 50</span>
          </span>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-b border-line px-3 py-1.5">
        <div role="toolbar" aria-label="Drawing tools" className="flex shrink-0 gap-0.5">
          {DRAW_TOOLS.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" onClick={() => draw.pick(id)} aria-pressed={draw.tool === id} aria-label={label} title={label}
              className={`grid h-8 w-8 place-items-center rounded-md transition ${draw.tool === id ? 'bg-brand/15 text-brand' : 'text-mute hover:bg-raised hover:text-ink'}`}>
              <Icon className="h-4 w-4" />
            </button>
          ))}
        </div>
        <button type="button" onClick={toggleFootprint} aria-pressed={footprint} title="Volume footprint: buy and sell volume at each price inside the candle"
          className={`flex h-8 shrink-0 items-center gap-1.5 rounded-md border-l border-line px-2.5 text-xs font-medium ${footprint ? 'bg-brand/15 text-brand' : 'text-mute hover:text-ink'}`}>
          <Footprints className="h-3.5 w-3.5" /> Footprint
        </button>
        <button type="button" onClick={toggleFvg} aria-pressed={showFvg} title="ICT Fair Value Gap (FVG) unmitigated zones"
          className={`flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium ${showFvg ? 'bg-brand/15 text-brand' : 'text-mute hover:text-ink'}`}>
          <Layers className="h-3.5 w-3.5" /> FVG{showFvg && fvg.count > 0 ? ` (${fvg.count})` : ''}
        </button>
        {draw.selected && (
          <button type="button" onClick={draw.removeSelected} className="flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-down hover:bg-down/10">
            <Trash2 className="h-3.5 w-3.5" /> Delete
          </button>
        )}
        {draw.count > 0 && !draw.selected && !drawing && (
          <button type="button" onClick={() => { if (confirmClear) { draw.clearAll(); setConfirmClear(false); } else setConfirmClear(true); }}
            className={`flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium ${confirmClear ? 'bg-down/10 text-down' : 'text-mute hover:text-ink'}`}>
            <Eraser className="h-3.5 w-3.5" /> {confirmClear ? `Delete all ${draw.count}?` : 'Clear'}
          </button>
        )}
        <p className={`min-w-0 shrink-0 text-[11px] sm:shrink ${draw.error ? 'text-down' : 'text-mute'}`} role={draw.error ? 'alert' : 'status'}>
          {draw.error || draw.hint || (draw.selected ? 'Selected. Delete removes it.' : draw.count ? 'Tap a drawing to select it. Only you can see your drawings.' : 'Pick a tool to draw. Only you can see your drawings.')}
        </p>
      </div>

      {/* In fill mode the chart is whatever is left after the header rows, so the card can never be taller than the screen. */}
      <div className={fill ? 'relative min-h-[240px] flex-1' : 'relative'} style={fill ? undefined : { height }}>
        <div ref={host} className="absolute inset-0" />
        <canvas ref={fvg.canvasRef} aria-hidden="true" className="pointer-events-none absolute left-0 top-0 z-[3]" />
        <canvas ref={swings.canvasRef} aria-hidden="true" className="pointer-events-none absolute left-0 top-0 z-[3]" />
        <canvas ref={fp.canvasRef} aria-hidden="true" className="pointer-events-none absolute left-0 top-0 z-[4]" />
        {footprintNote && (
          <p className="pointer-events-none absolute left-3 z-[6] max-w-[80%] truncate rounded-md border border-line bg-panel/90 px-2 py-1 text-[11px] text-mute" style={{ bottom: 'calc(18% + 32px)' }} role="status">{footprintNote}</p>
        )}
        {/* Above the chart only while a tool is active; otherwise every gesture goes to the chart. */}
        <canvas ref={draw.canvasRef} {...draw.canvasProps} aria-hidden="true"
          className={`absolute left-0 top-0 z-[5] touch-none ${drawing ? 'cursor-crosshair' : 'pointer-events-none'}`} />
        {lastBar && (
          <p className="pointer-events-none absolute left-3 z-[6] text-[11px] text-mute" style={{ bottom: 'calc(18% + 12px)' }}>
            Vol <span className={`gv-num font-mono ${lastBar.close >= lastBar.open ? 'text-up' : 'text-down'}`}>{compact(lastBar.volume ?? 0)}</span>
          </p>
        )}
        {showNews && nextNews && (
          <button type="button" onClick={() => useAppStore.getState().setActiveSection('news')} title="Open the News tab"
            className="absolute right-[76px] top-2 z-[6] max-w-[60%] truncate rounded-md border border-line bg-panel/90 px-2 py-1 text-[11px] text-mute hover:text-ink">
            <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-down align-middle" />
            {nextNews.title} · <span className="gv-num">{cambodiaTime(nextNews.time)}</span> · <span className="text-warn">{untilLabel(nextNews.time - nowSec)}</span>
          </button>
        )}
        {toast && (
          <button type="button" onClick={() => setToast(null)} role="status"
            className={`absolute left-3 top-3 z-10 rounded-lg border px-3 py-2 text-left text-xs shadow-lg shadow-black/50 ${toast.action === 'BUY' ? 'border-up/50 bg-[#0c1a12] text-up' : 'border-down/50 bg-[#1c0d0d] text-down'}`}>
            <span className="font-semibold">{toast.action} alert · {timeframe}</span>
            <span className="gv-num ml-2 font-mono text-ink">{toast.price.toFixed(2)}</span>
          </button>
        )}
        {(isLoading || (isError && bars.length === 0)) && (
          <div className="absolute inset-0 grid place-items-center text-sm text-mute">
            {isError ? 'Price feed unavailable. Retrying…' : 'Loading chart…'}
          </div>
        )}
      </div>
    </div>
  );
}
