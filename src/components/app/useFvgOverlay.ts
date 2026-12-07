'use client';

import { useEffect, useMemo, useRef, type RefObject } from 'react';
import type { IChartApi, ISeriesApi, Time } from 'lightweight-charts';
import type { OHLCVCandle } from '@/types/market';

const CAMBODIA_SHIFT = 7 * 3600;

export interface FvgZone {
  dir: 'BUY' | 'SELL';
  startTime: number;
  top: number;
  bottom: number;
  mid: number;
}

/**
 * Detects active (unmitigated) 3-bar ICT Fair Value Gaps (FVG) with displacement >= 0.55 ATR and gap >= 0.25 ATR.
 * Pure & fast: runs directly on the visible chart candles on any timeframe (M1, M5, M15, H1, H4, D1).
 */
export function detectFvgZones(bars: readonly OHLCVCandle[], maxZones = 4): FvgZone[] {
  if (bars.length < 20) return [];
  const atrArr = new Float64Array(bars.length);
  let a = 0;
  for (let i = 0; i < bars.length; i++) {
    const c = bars[i]!;
    const tr = i === 0
      ? c.high - c.low
      : Math.max(c.high - c.low, Math.abs(c.high - bars[i - 1]!.close), Math.abs(c.low - bars[i - 1]!.close));
    a = i < 14 ? (a * i + tr) / (i + 1) : (a * 13 + tr) / 14;
    atrArr[i] = a;
  }

  const active: FvgZone[] = [];
  const start = Math.max(15, bars.length - 40);
  for (let i = start; i < bars.length; i++) {
    const c0 = bars[i - 2]!;
    const c1 = bars[i - 1]!;
    const c2 = bars[i]!;
    const atr = atrArr[i]!;
    if (!(atr > 0)) continue;
    const disp = Math.abs(c1.close - c1.open);
    if (disp < 0.55 * atr) continue;

    let dir: 'BUY' | 'SELL' | null = null;
    let top = 0;
    let bottom = 0;
    if (c2.low > c0.high && c2.low - c0.high >= 0.25 * atr && c1.close > c1.open) {
      dir = 'BUY';
      top = c2.low;
      bottom = c0.high;
    } else if (c2.high < c0.low && c0.low - c2.high >= 0.25 * atr && c1.close < c1.open) {
      dir = 'SELL';
      top = c0.low;
      bottom = c2.high;
    }
    if (!dir) continue;

    // Check if any subsequent bar completely invalidated / filled through the far edge of the FVG
    let mitigated = false;
    for (let j = i + 1; j < bars.length; j++) {
      const later = bars[j]!;
      if (dir === 'BUY' && later.low <= bottom) {
        mitigated = true;
        break;
      }
      if (dir === 'SELL' && later.high >= top) {
        mitigated = true;
        break;
      }
    }
    if (!mitigated) {
      active.push({
        dir,
        startTime: c0.time,
        top,
        bottom,
        mid: (top + bottom) / 2,
      });
    }
  }

  return active.slice(-maxZones);
}

export function useFvgOverlay(input: {
  host: RefObject<HTMLDivElement | null>;
  chart: RefObject<IChartApi | null>;
  series: RefObject<ISeriesApi<'Candlestick'> | null>;
  bars: OHLCVCandle[];
  offset: number;
  enabled: boolean;
}) {
  const { host, chart, series, bars, offset, enabled } = input;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const zones = useMemo(() => (enabled ? detectFvgZones(bars, 4) : []), [bars, enabled]);
  const stamp = `${enabled ? 1 : 0}:${offset}:${zones.length}:${zones.at(-1)?.startTime ?? 0}:${bars.at(-1)?.close ?? 0}`;
  const live = useRef({ bars, zones, offset, enabled, stamp });

  useEffect(() => {
    live.current = { bars, zones, offset, enabled, stamp };
  }, [bars, zones, offset, enabled, stamp]);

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
      if (!l.enabled || !l.zones.length) return;

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, right, bottom);
      ctx.clip();

      const lastBarTime = l.bars.at(-1)?.time;
      const lastBarX = lastBarTime != null ? ts.timeToCoordinate((lastBarTime + CAMBODIA_SHIFT) as Time) : null;
      const spacing = ts.options().barSpacing || 8;
      const maxX2 = lastBarX !== null ? Math.min(right - 4, lastBarX + spacing * 4) : right - 4;

      for (const z of l.zones) {
        const yTop = s.priceToCoordinate(z.top + l.offset);
        const yBot = s.priceToCoordinate(z.bottom + l.offset);
        if (yTop === null || yBot === null) continue;

        const rawX = ts.timeToCoordinate((z.startTime + CAMBODIA_SHIFT) as Time);
        const x1 = rawX === null ? 0 : Math.max(0, Math.min(maxX2, rawX));
        const x2 = Math.min(right - 4, Math.max(x1 + 36, maxX2));
        const width = x2 - x1;
        if (width <= 2) continue;

        const topPx = Math.min(yTop, yBot);
        const boxH = Math.max(2, Math.abs(yBot - yTop));
        const isBuy = z.dir === 'BUY';

        // Translucent FVG zone fill
        ctx.fillStyle = isBuy ? 'rgba(34, 197, 94, 0.13)' : 'rgba(239, 68, 68, 0.13)';
        ctx.fillRect(x1, topPx, width, boxH);

        // Top & bottom crisp border lines
        ctx.strokeStyle = isBuy ? 'rgba(34, 197, 94, 0.50)' : 'rgba(239, 68, 68, 0.50)';
        ctx.lineWidth = 1;
        ctx.setLineDash([]);
        ctx.strokeRect(x1 + 0.5, topPx + 0.5, Math.max(1, width - 1), Math.max(1, boxH - 1));

        // Subtle dashed 50% CE (Consequent Encroachment) midpoint line
        const yMid = topPx + boxH / 2;
        if (boxH >= 10) {
          ctx.strokeStyle = isBuy ? 'rgba(34, 197, 94, 0.30)' : 'rgba(239, 68, 68, 0.30)';
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(x1, yMid);
          ctx.lineTo(x2, yMid);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // Right-aligned subtle label inside bounded box
        if (boxH >= 12 && width >= 44) {
          ctx.font = '600 10px var(--font-inter), Inter, sans-serif';
          ctx.fillStyle = isBuy ? 'rgba(74, 222, 128, 0.90)' : 'rgba(248, 113, 113, 0.90)';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          ctx.fillText(isBuy ? 'FVG +' : 'FVG -', x2 - 6, yMid);
        }
      }

      ctx.restore();
    };

    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [host, chart, series]);

  return { canvasRef, count: zones.length };
}
