'use client';

import { useEffect, useMemo, useRef, type RefObject } from 'react';
import type { IChartApi, ISeriesApi, Time } from 'lightweight-charts';
import type { OHLCVCandle } from '@/types/market';

const CAMBODIA_SHIFT = 7 * 3600;

export type SwingLabel = 'HH' | 'HL' | 'LH' | 'LL' | 'SH' | 'SL';

export interface SwingPoint {
  kind: 'HIGH' | 'LOW';
  label: SwingLabel;
  time: number;
  price: number;
  bullish: boolean;
}

/**
 * Detects clean alternating structural Swing Highs & Swing Lows (HH, HL, LH, LL)
 * using confirmed fractal pivots (pivotN bars left & right). Pure & instant.
 */
export function detectSwingPoints(bars: readonly OHLCVCandle[], pivotN = 4, maxPoints = 14): SwingPoint[] {
  if (bars.length < pivotN * 2 + 3) return [];
  const start = Math.max(pivotN, bars.length - 220);
  const end = bars.length - 1 - pivotN;

  const raw: Array<{ kind: 'HIGH' | 'LOW'; time: number; price: number }> = [];
  for (let i = start; i <= end; i++) {
    const c = bars[i]!;
    let isHigh = true;
    let isLow = true;
    for (let j = i - pivotN; j <= i + pivotN; j++) {
      if (j === i) continue;
      if (bars[j]!.high >= c.high) isHigh = false;
      if (bars[j]!.low <= c.low) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) {
      const last = raw.at(-1);
      if (last && last.kind === 'HIGH') {
        if (c.high > last.price) raw[raw.length - 1] = { kind: 'HIGH', time: c.time, price: c.high };
      } else {
        raw.push({ kind: 'HIGH', time: c.time, price: c.high });
      }
    } else if (isLow) {
      const last = raw.at(-1);
      if (last && last.kind === 'LOW') {
        if (c.low < last.price) raw[raw.length - 1] = { kind: 'LOW', time: c.time, price: c.low };
      } else {
        raw.push({ kind: 'LOW', time: c.time, price: c.low });
      }
    }
  }

  let prevHigh: number | null = null;
  let prevLow: number | null = null;
  const labeled: SwingPoint[] = [];
  for (const pt of raw) {
    if (pt.kind === 'HIGH') {
      const label: SwingLabel = prevHigh === null ? 'SH' : pt.price > prevHigh ? 'HH' : 'LH';
      labeled.push({ kind: 'HIGH', label, time: pt.time, price: pt.price, bullish: label !== 'LH' });
      prevHigh = pt.price;
    } else {
      const label: SwingLabel = prevLow === null ? 'SL' : pt.price > prevLow ? 'HL' : 'LL';
      labeled.push({ kind: 'LOW', label, time: pt.time, price: pt.price, bullish: label === 'HL' });
      prevLow = pt.price;
    }
  }

  return labeled.slice(-maxPoints);
}

export function useSwingsOverlay(input: {
  host: RefObject<HTMLDivElement | null>;
  chart: RefObject<IChartApi | null>;
  series: RefObject<ISeriesApi<'Candlestick'> | null>;
  bars: OHLCVCandle[];
  offset: number;
}) {
  const { host, chart, series, bars, offset } = input;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const points = useMemo(() => detectSwingPoints(bars, 4, 14), [bars]);
  const stamp = `${offset}:${points.length}:${points.at(-1)?.time ?? 0}:${bars.at(-1)?.close ?? 0}`;
  const live = useRef({ bars, points, offset, stamp });

  useEffect(() => {
    live.current = { bars, points, offset, stamp };
  }, [bars, points, offset, stamp]);

  useEffect(() => {
    let raf = 0;
    let signature = '';

    const frame = () => {
      raf = requestAnimationFrame(frame);
      const cv = canvasRef.current;
      const c = chart.current;
      const s = series.current;
      const h = host.current;
      if (!cv || !c || !s || !h) return;

      const l = live.current;
      const right = Math.max(1, h.clientWidth - c.priceScale('right').width());
      const bottom = Math.max(1, h.clientHeight - c.timeScale().height());
      const ts = c.timeScale();
      const range = ts.getVisibleLogicalRange();
      const ref = (l.bars.at(-1)?.close ?? 0) + l.offset;
      const next = [right, bottom, range?.from, range?.to, s.priceToCoordinate(ref), s.priceToCoordinate(ref * 1.01), l.stamp].join(':');
      if (next === signature) return;
      signature = next;

      const dpr = window.devicePixelRatio || 1;
      const w = Math.round(right * dpr);
      const ht = Math.round(bottom * dpr);
      if (cv.width !== w || cv.height !== ht) {
        cv.width = w;
        cv.height = ht;
        cv.style.width = `${right}px`;
        cv.style.height = `${bottom}px`;
      }
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, right, bottom);
      if (!l.points.length) return;

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, right, bottom);
      ctx.clip();
      ctx.font = '700 9px var(--font-inter), Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      for (const pt of l.points) {
        const x = ts.timeToCoordinate((pt.time + CAMBODIA_SHIFT) as Time);
        const y = s.priceToCoordinate(pt.price + l.offset);
        if (x === null || y === null || x < 14 || x > right - 14 || y < 12 || y > bottom - 12) continue;

        const isHigh = pt.kind === 'HIGH';
        const color = pt.bullish ? '#4ade80' : '#f87171';
        const bg = pt.bullish ? 'rgba(12, 26, 18, 0.82)' : 'rgba(28, 13, 13, 0.82)';
        const border = pt.bullish ? 'rgba(74, 222, 128, 0.45)' : 'rgba(248, 113, 113, 0.45)';

        // Small dot at exact wick tip
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(x, y, 2, 0, Math.PI * 2);
        ctx.fill();

        // Compact pill label (HH / HL / LH / LL) above high or below low
        const labelY = isHigh ? y - 12 : y + 12;
        const padW = 20;
        const padH = 13;
        ctx.fillStyle = bg;
        ctx.strokeStyle = border;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(x - padW / 2, labelY - padH / 2, padW, padH, 3);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = color;
        ctx.fillText(pt.label, x, labelY + 0.5);
      }

      ctx.restore();
    };

    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [host, chart, series]);

  return { canvasRef };
}
