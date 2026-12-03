'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { IChartApi, ISeriesApi, Time } from 'lightweight-charts';
import { FOOTPRINT_LOWER, type FootprintBar } from '@/lib/market/footprint';
import type { OHLCVCandle, Timeframe } from '@/types/market';

export interface FootprintResponse {
  symbol: string;
  timeframe: Timeframe;
  lower: Timeframe;
  provider: 'exness' | 'binance';
  rowSize: number;
  volumeKind: 'tick' | 'traded';
  bars: FootprintBar[];
}

/** What the canvas is showing right now, so the chart can tell the member why numbers are missing. */
export type FootprintMode = 'off' | 'numbers' | 'bars' | 'zoom';

const CAMBODIA_SHIFT = 7 * 3600; // same axis shift as the candles
const UP = '#22c55e';
const DOWN = '#ef4444';
const POC = '#e9b949';
const INK = '#d7dbe0';
const MUTE = '#8a9099';
/** Bar spacing (px per candle) from which numbers fit beside the candle. */
export const FOOTPRINT_NUMBERS_SPACING = 60;
const BARS_SPACING = 10;

/** At most four characters, so two numbers fit beside one candle. */
function short(v: number) {
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`;
  if (a >= 1e5) return `${Math.round(v / 1e3)}K`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  if (a >= 100) return String(Math.round(v));
  if (a >= 10) return v.toFixed(0);
  return v.toFixed(a >= 1 || a === 0 ? 1 : 2).replace(/\.0+$/, '');
}

/** 1, 2, 5, 10, 20, 50... the smallest of them that is at least `n`. */
function niceMultiple(n: number) {
  let base = 1;
  for (;;) {
    for (const m of [1, 2, 5]) if (m * base >= n) return m * base;
    base *= 10;
  }
}

/** Join neighbouring rows when one row is too thin to draw; `k` rows become one. */
function mergeRows(bar: FootprintBar, step: number, k: number): Array<[number, number, number]> {
  if (k <= 1) return bar.rows;
  const merged = new Map<number, [number, number]>();
  for (const [price, buy, sell] of bar.rows) {
    const group = Math.floor(Math.round(price / step) / k);
    const cell = merged.get(group) ?? [0, 0];
    cell[0] += buy; cell[1] += sell;
    merged.set(group, cell);
  }
  return [...merged.entries()].sort((a, b) => b[0] - a[0]).map(([g, [b, s]]) => [g * k * step, b, s]);
}

export function useFootprint(input: {
  host: RefObject<HTMLDivElement | null>;
  chart: RefObject<IChartApi | null>;
  series: RefObject<ISeriesApi<'Candlestick'> | null>;
  /** Candles on screen, broker offset already applied. */
  bars: readonly OHLCVCandle[];
  timeframe: Timeframe;
  symbol: string;
  /** Broker offset of this market; footprint prices come raw from the feed and are shifted by it. */
  offset: number;
  /** Feed the candles on screen came from. */
  provider?: string;
  enabled: boolean;
}) {
  const { host, chart, series, bars, timeframe, symbol, offset, provider, enabled } = input;
  const canvas = useRef<HTMLCanvasElement>(null);
  const supported = Boolean(FOOTPRINT_LOWER[timeframe]);
  const source = provider === 'exness' || provider === 'binance' ? provider : null;
  const [mode, setMode] = useState<FootprintMode>('off');

  const query = useQuery<FootprintResponse>({
    queryKey: ['market-footprint', symbol, timeframe, source],
    enabled: enabled && supported && source !== null,
    queryFn: async () => {
      const params = new URLSearchParams({ symbol, timeframe, source: source! });
      const res = await fetch(`/api/market/footprint?${params.toString()}`);
      if (!res.ok) throw new Error('Footprint unavailable');
      return (await res.json()) as FootprintResponse;
    },
    refetchInterval: 15_000,
    staleTime: 10_000,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const live = useRef({ bars, offset, data: query.data, enabled: enabled && supported, stamp: 0 });
  useEffect(() => {
    Object.assign(live.current, { bars, offset, data: query.data, enabled: enabled && supported });
    live.current.stamp++;
  }, [bars, offset, query.data, enabled, supported]);

  useEffect(() => {
    let raf = 0;
    let signature = '';
    let shown: FootprintMode = 'off';
    const report = (next: FootprintMode) => { if (next !== shown) { shown = next; setMode(next); } };
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const cv = canvas.current, c = chart.current, s = series.current, h = host.current;
      if (!cv || !c || !s || !h) return;
      const l = live.current;
      const right = Math.max(1, h.clientWidth - c.priceScale('right').width());
      const bottom = Math.max(1, h.clientHeight - c.timeScale().height());
      const ts = c.timeScale();
      const range = ts.getVisibleLogicalRange();
      const ref = l.bars.at(-1)?.close ?? 0;
      const next = [right, bottom, range?.from, range?.to, s.priceToCoordinate(ref), s.priceToCoordinate(ref * 1.01), l.stamp].join(':');
      if (next === signature) return;
      signature = next;
      const dpr = window.devicePixelRatio || 1;
      const w = Math.round(right * dpr), ht = Math.round(bottom * dpr);
      if (cv.width !== w || cv.height !== ht) { cv.width = w; cv.height = ht; cv.style.width = `${right}px`; cv.style.height = `${bottom}px`; }
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, right, bottom);
      const data = l.data;
      if (!l.enabled || !data || !data.bars.length || !l.bars.length) { report('off'); return; }

      const spacing = ts.options().barSpacing;
      if (spacing < BARS_SPACING) { report('zoom'); return; }
      const numbers = spacing >= FOOTPRINT_NUMBERS_SPACING;
      report(numbers ? 'numbers' : 'bars');

      const step = data.rowSize;
      const y0 = s.priceToCoordinate(ref), y1 = s.priceToCoordinate(ref + step);
      if (y0 === null || y1 === null) return;
      const rowPx = Math.abs(y0 - y1);
      if (!(rowPx > 0)) return;
      const need = numbers ? 11 : 3;
      const k = rowPx >= need ? 1 : niceMultiple(Math.ceil(need / rowPx));
      const candleByTime = new Map(l.bars.map((b) => [b.time, b] as const));
      const half = spacing / 2 - 1;
      const fontPx = Math.max(8, Math.min(11, Math.floor(rowPx * k) - 2));

      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, right, bottom); ctx.clip();
      ctx.textBaseline = 'middle';
      for (const bar of data.bars) {
        const x = ts.timeToCoordinate((bar.time + CAMBODIA_SHIFT) as Time);
        if (x === null || x < -half || x > right + half) continue;
        const rows = mergeRows(bar, step, k);
        let peak = 0, pocPrice = rows[0]?.[0] ?? 0, pocTotal = -1;
        for (const [price, buy, sell] of rows) {
          peak = Math.max(peak, buy, sell);
          if (buy + sell > pocTotal) { pocTotal = buy + sell; pocPrice = price; }
        }
        if (!(peak > 0)) continue;

        for (const [price, buy, sell] of rows) {
          const top = s.priceToCoordinate(price + k * step + l.offset), base = s.priceToCoordinate(price + l.offset);
          if (top === null || base === null) continue;
          const yTop = Math.min(top, base), height = Math.max(1, Math.abs(base - top) - 1);
          if (numbers) {
            // Cover the wide candle body, then tint each side by how much traded there.
            ctx.fillStyle = 'rgba(13,16,20,0.9)';
            ctx.fillRect(x - half, yTop, half * 2, height);
            ctx.fillStyle = `rgba(239,68,68,${(0.08 + 0.42 * (sell / peak)).toFixed(3)})`;
            ctx.fillRect(x - half, yTop, half - 2, height);
            ctx.fillStyle = `rgba(34,197,94,${(0.08 + 0.42 * (buy / peak)).toFixed(3)})`;
            ctx.fillRect(x + 2, yTop, half - 2, height);
            const mid = yTop + height / 2;
            const sellHeavy = sell > buy * 3 && sell > 0, buyHeavy = buy > sell * 3 && buy > 0;
            ctx.font = `${sellHeavy ? '700 ' : ''}${fontPx}px ui-monospace, monospace`;
            ctx.textAlign = 'right';
            ctx.fillStyle = sellHeavy ? '#ff8a8a' : INK;
            ctx.fillText(short(sell), x - 5, mid);
            ctx.font = `${buyHeavy ? '700 ' : ''}${fontPx}px ui-monospace, monospace`;
            ctx.textAlign = 'left';
            ctx.fillStyle = buyHeavy ? '#7dffb0' : INK;
            ctx.fillText(short(buy), x + 5, mid);
          } else {
            ctx.fillStyle = 'rgba(239,68,68,0.6)';
            ctx.fillRect(x - (half * sell) / peak, yTop, (half * sell) / peak, height);
            ctx.fillStyle = 'rgba(34,197,94,0.6)';
            ctx.fillRect(x, yTop, (half * buy) / peak, height);
          }
          if (price === pocPrice) {
            ctx.strokeStyle = POC;
            ctx.lineWidth = 1;
            ctx.strokeRect(Math.round(x - half) + 0.5, Math.round(yTop) + 0.5, Math.round(half * 2) - 1, Math.max(1, Math.round(height) - 1));
          }
        }

        if (!numbers) continue;
        // A thin candle down the middle, since the numbers cover the real one.
        const candle = candleByTime.get(bar.time);
        if (!candle) continue;
        const yh = s.priceToCoordinate(candle.high), yl = s.priceToCoordinate(candle.low), yo = s.priceToCoordinate(candle.open), yc = s.priceToCoordinate(candle.close);
        if (yh === null || yl === null || yo === null || yc === null) continue;
        const color = candle.close >= candle.open ? UP : DOWN;
        ctx.fillStyle = color;
        ctx.fillRect(Math.round(x), yh, 1, Math.max(1, yl - yh));
        ctx.fillRect(Math.round(x) - 1, Math.min(yo, yc), 3, Math.max(1, Math.abs(yc - yo)));
        // Delta and total under the candle.
        ctx.font = '10px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = bar.delta >= 0 ? UP : DOWN;
        ctx.fillText(`${bar.delta >= 0 ? '+' : ''}${short(bar.delta)}`, x, yl + 12);
        ctx.fillStyle = MUTE;
        ctx.fillText(short(bar.total), x, yl + 24);
      }
      ctx.restore();
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [chart, series, host]);

  return {
    canvasRef: canvas,
    supported,
    mode,
    isLoading: enabled && supported && query.isLoading,
    isError: enabled && supported && query.isError,
    lower: query.data?.lower ?? FOOTPRINT_LOWER[timeframe] ?? null,
    rowSize: query.data?.rowSize ?? null,
    volumeKind: query.data?.volumeKind ?? null,
  };
}
