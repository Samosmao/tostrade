'use client';

import { ChevronDown } from 'lucide-react';
import type { MarketCandlesApiResponse } from '@/lib/hooks/useMarketData';
import type { TechnicalSignal } from '@/types/signal';

export function TechnicalContext({ data, signal, strategy }: { data?: MarketCandlesApiResponse; signal: TechnicalSignal | null; strategy: string }) {
  const m = data?.indicators.summary;
  const value = (number?: number | null) => number == null ? '—' : number.toFixed(data?.digits ?? 5);
  return <aside className="gv-context" aria-label="Technical context">
    <details open>
      <summary><span>Market structure</span><ChevronDown size={14} aria-hidden /></summary>
      <dl>
        <div><dt>Trend</dt><dd>{m?.trendBias.replaceAll('_',' ') ?? '—'}</dd></div>
        <div><dt>EMA stack</dt><dd>{m?.emaAlignment.replaceAll('_',' ') ?? '—'}</dd></div>
        <div><dt>Nearest support</dt><dd>{value(m?.nearestSupport)}</dd></div>
        <div><dt>Nearest resistance</dt><dd>{value(m?.nearestResistance)}</dd></div>
        <div><dt>RSI · 14</dt><dd>{value(m?.rsi14)}</dd></div>
        <div><dt>ATR · 14</dt><dd>{value(m?.atr14)}</dd></div>
      </dl>
    </details>
    <details open>
      <summary><span>Active strategy</span><ChevronDown size={14} aria-hidden /></summary>
      <div className="gv-context-body"><strong>{signal?.strategyName ?? strategy}</strong>
        <p>{signal ? signal.direction.replaceAll('_',' ') + ' · ' + signal.timeframe : 'Awaiting strategy evaluation'}</p>
        {signal && signal.direction !== 'NO_TRADE' && <dl>
          <div><dt>Entry</dt><dd>{value(signal.entry)}</dd></div>
          <div><dt>Stop loss</dt><dd>{value(signal.stopLoss)}</dd></div>
          <div><dt>Target 1</dt><dd>{value(signal.tp1)}</dd></div>
          <div><dt>Target 2</dt><dd>{value(signal.tp2)}</dd></div>
          <div><dt>Target 3</dt><dd>{value(signal.tp3)}</dd></div>
        </dl>}
      </div>
    </details>
    <details>
      <summary><span>Data provenance</span><ChevronDown size={14} aria-hidden /></summary>
      <div className="gv-context-body"><strong>{data?.providerName ?? 'Waiting for data'}</strong>
        <p>{data?.isDemo ? 'Deterministic simulation' : data ? `${data.symbol} · ${data.timeframe} · ${data.liveState} · provider OHLC` : 'Provider status unavailable'}</p>
      </div>
    </details>
  </aside>;
}
