'use client';

import { useEffect, useRef, useState } from 'react';
import { Camera, Copy, Maximize, RotateCcw, Target, X } from 'lucide-react';
import { useMarketCandles } from '@/lib/hooks/useMarketData';
import { useAppStore, type ChartSeriesType } from '@/lib/store/useAppStore';
import type { ChartDrawing } from '@/types/drawing';
import { TIMEFRAMES, type OHLCVCandle, type Timeframe } from '@/types/market';
import { ChartCore, type ChartCoreHandle } from './ChartCore';

interface Props {
  paneId: string;
  timeframe: Timeframe;
  chartType?: ChartSeriesType;
  height?: number;
  compactHeader?: boolean;
  showDrawingLayer?: boolean;
  onTimeframeChange?: (tf: Timeframe) => void;
}

function DrawingInspector({ drawing }: { drawing: ChartDrawing }) {
  const { updateDrawing, deleteDrawing, setSelectedDrawingId } = useAppStore.getState();
  const apply = (patch: Partial<ChartDrawing>) => void updateDrawing(drawing.id, patch);
  return <div className="gv-drawing-inspector">
    <strong>{drawing.type.replaceAll('_',' ')}</strong>
    <input aria-label="Drawing label" defaultValue={drawing.label} maxLength={200}
      onBlur={e => { if (e.currentTarget.value !== (drawing.label ?? '')) apply({ label:e.currentTarget.value }); }}
      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
    <input aria-label="Drawing color" type="color" value={/^#[a-f0-9]{6}$/i.test(drawing.style.color) ? drawing.style.color : '#996415'}
      onChange={e => apply({ style:{ ...drawing.style, color:e.target.value, fillColor:e.target.value } })} />
    <select aria-label="Drawing line style" value={drawing.style.lineStyle} onChange={e => apply({ style:{ ...drawing.style, lineStyle:e.target.value as ChartDrawing['style']['lineStyle'] } })}>
      <option value="solid">Solid</option><option value="dashed">Dashed</option><option value="dotted">Dotted</option>
    </select>
    <select aria-label="Drawing line width" value={drawing.style.lineWidth} onChange={e => apply({ style:{ ...drawing.style, lineWidth:Number(e.target.value) as ChartDrawing['style']['lineWidth'] } })}>
      {[1,2,3,4].map(n => <option key={n} value={n}>{n}px</option>)}
    </select>
    <button type="button" onClick={() => apply({ locked:!drawing.locked })}>{drawing.locked ? 'Unlock' : 'Lock'}</button>
    <button type="button" onClick={() => apply({ hidden:!drawing.hidden })}>{drawing.hidden ? 'Show' : 'Hide'}</button>
    <button type="button" disabled={drawing.locked} onClick={() => void deleteDrawing(drawing.id)}>Delete</button>
    <button type="button" onClick={() => setSelectedDrawingId(null)}>Close</button>
  </div>;
}

const EMPTY: OHLCVCandle[] = [];

export function XauusdChartPane({ paneId, timeframe, chartType = 'candlestick', height = 500, compactHeader = false, showDrawingLayer = true, onTimeframeChange }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<ChartCoreHandle>(null);
  const [full, setFull] = useState(false);
  const [hover, setHover] = useState<OHLCVCandle | null>(null);
  const symbol=useAppStore(s=>s.activeSymbol);
  const preferredProvider = useAppStore(s => s.preferredProvider);
  const allowDemoFallback = useAppStore(s => s.allowDemoFallback);
  const latestSignal = useAppStore(s => s.latestSignal);
  const showSignal = useAppStore(s => s.showSignalOverlay);
  const drawings = useAppStore(s => s.drawings);
  const selected = useAppStore(s => s.selectedDrawingId);
  const { setShowSignalOverlay, setSelectedDrawingId, setLatestSignal } = useAppStore.getState();
  const { data, isLoading, isError, error } = useMarketCandles({ timeframe, preferredProvider, allowDemoFallback });
  const bars = data?.candles ?? EMPTY;
  const activeDrawing = showDrawingLayer ? drawings.find(d => d.symbol === symbol && d.id === selected && (d.timeframeScope === 'ALL' || d.timeframeScope.includes(timeframe))) : undefined;
  const visibleSignal = !data?.isStale && latestSignal?.symbol === symbol && latestSignal?.timeframe === timeframe && latestSignal.direction !== 'NO_TRADE' ? latestSignal : null;
  const latest = bars.at(-1);
  const bar = hover && bars.some(item => item === hover) ? hover : latest;

  useEffect(() => {
    const changed = () => setFull(document.fullscreenElement === host.current);
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  }, []);

  return <div className="gv-terminal-chart" ref={host}>
    <div className="gv-chart-controls">
      <div className="gv-chart-symbol"><strong className="px-2 py-0.5 text-xs font-semibold tracking-wider text-brand">XAUUSD</strong><span>{data?.liveState === 'MARKET_OPEN' ? 'Market open' : data?.liveState === 'MARKET_CLOSED' ? 'Market closed' : data?.liveState ?? (isError ? (error instanceof Error && ['RATE_LIMITED','STALE_DATA','MARKET_CLOSED'].includes(error.message) ? error.message : 'Disconnected') : 'Connecting')} · {data?.providerName ?? 'Market feed'} · {data?.deliveryStatus==='STREAMING'?'Live':data?.deliveryStatus?'Reconnecting':'Connecting'}</span></div>
      <div role="group" aria-label="Chart timeframe" className="gv-timeframes">
        {TIMEFRAMES.map(tf => <button type="button" key={tf} aria-pressed={timeframe === tf} onClick={() => onTimeframeChange?.(tf)}>{tf}</button>)}
      </div>
      <div className="gv-chart-actions">
        {visibleSignal && <>
          <button type="button" aria-pressed={showSignal} onClick={() => setShowSignalOverlay(!showSignal)}>Levels</button>
          <button type="button" title="Focus on signal" aria-label="Focus on signal" onClick={() => { setShowSignalOverlay(true); chart.current?.focus(visibleSignal.dataTimestamp); }}><Target size={15} /></button>
          <button type="button" aria-label="Copy signal summary" onClick={() => {
            const text = [visibleSignal.direction, visibleSignal.strategyName, 'Entry ' + visibleSignal.entry,
              'SL ' + visibleSignal.stopLoss, 'TP1 ' + visibleSignal.tp1, 'TP2 ' + visibleSignal.tp2, 'TP3 ' + visibleSignal.tp3].join(' · ');
            void navigator.clipboard?.writeText(text).catch(() => {});
          }}><Copy size={14} /></button>
          <button type="button" aria-label="Remove signal overlay" onClick={() => void setLatestSignal(null, false)}><X size={14} /></button>
        </>}
        <button type="button" title="Auto-fit" aria-label="Auto-fit" onClick={() => chart.current?.fit()}><RotateCcw size={15} /></button>
        <button type="button" title="Export chart" aria-label="Export chart" onClick={() => {
          const url = chart.current?.screenshot();
          if (!url) return;
          const link = document.createElement('a');
          link.href = url; link.download = 'tostrade-' + timeframe + '.png'; link.click();
        }}><Camera size={15} /></button>
        <button type="button" title="Toggle fullscreen" aria-label="Toggle fullscreen" onClick={() => {
          void (full ? document.exitFullscreen() : host.current?.requestFullscreen?.())?.catch(() => {});
        }}><Maximize size={15} /></button>
      </div>
    </div>
    <div className="gv-ohlc" aria-label="Candle data">
      {bar ? <>
        <time dateTime={new Date(bar.time * 1000).toISOString()}>{new Date(bar.time * 1000).toISOString().slice(0,16).replace('T',' ')} UTC</time>
        {(['open','high','low','close'] as const).map(key => <span key={key}>{key[0]!.toUpperCase()} <b>{bar[key].toFixed(data?.digits ?? 5)}</b></span>)}
      </> : <span>{isLoading ? 'Loading market data…' : 'Awaiting market data'}</span>}
    </div>
    {showDrawingLayer && drawings.length > 0 && <div className="gv-drawing-menu">
      <label>Saved drawings <select value={activeDrawing?.id ?? ''} onChange={e => setSelectedDrawingId(e.target.value || null)}>
        <option value="">Select drawing</option>
        {drawings.filter(d => d.symbol === symbol && (d.timeframeScope === 'ALL' || d.timeframeScope.includes(timeframe))).map(d =>
          <option key={d.id} value={d.id}>{d.label || d.type.replaceAll('_',' ')}{d.hidden ? ' · hidden' : ''}</option>)}
      </select></label>
    </div>}
    {activeDrawing && <DrawingInspector key={activeDrawing.id} drawing={activeDrawing} />}
    <div className="gv-canvas-wrap">
      <ChartCore key={symbol+timeframe} symbol={symbol} digits={data?.digits ?? 5} ref={chart} paneId={paneId} timeframe={timeframe} bars={bars}
        dataStale={!data || data.isStale || isError} indicatorData={data?.indicators} chartType={chartType} signal={showSignal ? visibleSignal : null}
        height={full ? Math.max(280, window.innerHeight - 170) : height} compact={compactHeader}
        enableDrawings={showDrawingLayer} onHover={setHover} />
      {(isLoading || isError || !bars.length) && <div role="status" className="gv-chart-message">
        {isLoading ? 'Loading normalized market data…' : isError ? (error instanceof Error ? error.message : 'Market data unavailable') : 'No candles available'}
      </div>}
    </div>
  </div>;
}
