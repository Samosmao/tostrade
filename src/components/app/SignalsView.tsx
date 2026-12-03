'use client';

import React, { useState } from 'react';
import { Crosshair, Loader2, Radio } from 'lucide-react';
import { DESK_SYMBOL_IDS, DESK_SYMBOLS, symbolCode, type DeskSymbol } from '@/lib/market/symbols';
import type { SignalRow, SignalRowStatus } from '@/lib/signals/feedTypes';
import { useAppStore } from '@/lib/store/useAppStore';
import { offsetFor, useBrokerOffset } from '@/lib/store/useBrokerOffset';
import { useSignalFeed } from './SignalFeedWatcher';

const RESULT: Record<SignalRowStatus, { label: string; tone: string }> = {
  OPEN: { label: 'Running', tone: 'gv-chip-brand' },
  TP1: { label: 'TP1 hit', tone: 'gv-chip-up' },
  TP2: { label: 'TP2 hit', tone: 'gv-chip-up' },
  SL: { label: 'SL hit', tone: 'gv-chip-down' },
  EXPIRED: { label: 'Expired', tone: 'gv-chip-mute' },
};

const when = (ms: number) => new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function Card({ r, offset }: { r: SignalRow; offset: number }) {
  const [open, setOpen] = useState(false);
  const buy = r.direction === 'BUY';
  const res = RESULT[r.status];
  const row = (label: string, v: number | null, tone = 'text-ink') => (
    <div className="flex justify-between py-1.5"><span className="text-mute">{label}</span><span className={`gv-num font-mono ${tone}`}>{v == null ? '—' : (v + offset).toFixed(2)}</span></div>
  );
  return (
    <article className="gv-card p-4 text-sm">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={`gv-chip ${buy ? 'gv-chip-up' : 'gv-chip-down'}`}>{r.direction}</span>
          <span className="text-xs text-mute">{symbolCode(r.symbol)} · {r.timeframe}</span>
        </div>
        <span className={`gv-chip ${res.tone}`}>{res.label}{r.status === 'TP1' && r.running ? ' · running' : ''}</span>
      </div>
      <div className="mt-3 divide-y divide-line">
        {row('Entry', r.entry)}
        {row('Stop loss', r.stopLoss, 'text-down')}
        {row('Take profit 1', r.tp1, 'text-up')}
        {row('Take profit 2', r.tp2, 'text-up')}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px] text-mute">
        {r.voters > 0 && <span className="gv-chip gv-chip-mute">AI {r.agreeing}/{r.voters}</span>}
        <span className="gv-chip gv-chip-mute">{r.strategiesFor} strategies</span>
        {r.regime && <span className="gv-chip gv-chip-mute" title={r.adx != null ? `ADX ${Math.round(r.adx)}` : undefined}>{r.regime === 'TRENDING' ? 'Trending' : r.regime === 'RANGING' ? 'Ranging' : 'Mixed'}</span>}
        <span className="gv-chip gv-chip-mute">{r.voters > 0 ? `AI confidence ${r.quality}%` : `Quality ${r.quality}`}</span>
      </div>
      {r.cautions.length > 0 && (
        <ul className="mt-3 space-y-1 text-[11px] text-warn" aria-label="Cautions">
          {r.cautions.map((c) => <li key={c} className="flex gap-1.5"><span aria-hidden="true">!</span><span>{c}</span></li>)}
        </ul>
      )}
      <p className="mt-3 truncate text-[11px] text-mute" title={r.strategyName}>{when(r.createdAt)} · {r.strategyName}</p>
      {r.votes.length > 0 && (
        <>
          <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="mt-2 text-[11px] text-brand hover:underline">{open ? 'Hide AI reasons' : 'Why the AI agreed'}</button>
          {open && (
            <ul className="mt-2 space-y-2">
              {r.votes.map((v) => (
                <li key={v.label} className="rounded-lg bg-raised px-3 py-2 text-[11px] leading-relaxed">
                  <span className="font-medium text-ink">{v.label}: {v.vote ?? 'no answer'}{v.confidence != null ? ` ${v.confidence}%` : ''}</span>
                  {v.reason && <p className="mt-0.5 text-mute">{v.reason.en}</p>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </article>
  );
}

const TABS = 'rounded-md px-3 py-1 text-xs font-medium';

export function SignalsView() {
  const { data, isLoading, error } = useSignalFeed();
  const offsets = useBrokerOffset((s) => s.all);
  const setActiveSection = useAppStore((s) => s.setActiveSection);
  const [picked, setMarket] = useState<'ALL' | DeskSymbol>('ALL');
  const [filter, setFilter] = useState<'ALL' | 'RUNNING' | 'WON' | 'LOST'>('ALL');
  // Only markets the super admin has on. Older responses carry no list; then every market is offered.
  const offered = data?.markets ? data.markets.filter((m) => m.enabled).map((m) => m.symbol) : DESK_SYMBOL_IDS;
  const market = picked !== 'ALL' && !offered.includes(picked) ? 'ALL' : picked;

  // Each market keeps its own record: the numbers follow the market tab.
  const scoped = market === 'ALL' ? data : data?.bySymbol?.find((b) => b.symbol === market);
  const all = (data?.signals ?? []).filter((r) => market === 'ALL' || r.symbol === market);
  const shown = all.filter((r) => filter === 'ALL' || (filter === 'RUNNING' && r.running) || (filter === 'WON' && (r.status === 'TP1' || r.status === 'TP2')) || (filter === 'LOST' && r.status === 'SL'));
  const s = scoped?.stats;
  const frames = scoped?.byTimeframe ?? [];
  const models = scoped?.byModel ?? [];
  const memory = market === 'ALL' ? undefined : data?.bySymbol?.find((b) => b.symbol === market)?.memory;
  const stats: Array<[string, string, string]> = [
    ['Win rate', s?.winRate == null ? '—' : `${s.winRate}%`, s && s.wins + s.losses ? `${s.wins} won · ${s.losses} lost` : 'No closed signals yet'],
    ['Signals', String(s?.total ?? 0), `${s?.running ?? 0} running`],
    ['Take profit', String(s?.wins ?? 0), `TP1 ${s?.tp1 ?? 0} · TP2 ${s?.tp2 ?? 0}`],
    ['Stop loss', String(s?.losses ?? 0), `${s?.expired ?? 0} expired`],
  ];
  const scannerNotes = (data?.scanner.symbols ?? []).filter((n) => market === 'ALL' || n.symbol === market);

  return (
    <section aria-label="Signals" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-semibold">Signals</h1>
          <p className="text-xs text-mute">Found by the scanner, confirmed by the AI panel, and scored automatically. Losses are never hidden.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {offered.length > 1 && <div role="group" aria-label="Market" className="flex rounded-lg border border-line bg-raised p-0.5">
            <button type="button" onClick={() => setMarket('ALL')} aria-pressed={market === 'ALL'} className={`${TABS} ${market === 'ALL' ? 'bg-panel text-ink' : 'text-mute'}`}>All markets</button>
            {offered.map((id) => (
              <button key={id} type="button" onClick={() => setMarket(id)} aria-pressed={market === id} className={`${TABS} ${market === id ? 'bg-panel text-ink' : 'text-mute'}`}>{DESK_SYMBOLS[id].code}</button>
            ))}
          </div>}
          <div role="group" aria-label="Filter" className="flex rounded-lg border border-line bg-raised p-0.5">
            {(['ALL', 'RUNNING', 'WON', 'LOST'] as const).map((f) => (
              <button key={f} type="button" onClick={() => setFilter(f)} aria-pressed={filter === f}
                className={`${TABS} ${filter === f ? 'bg-panel text-ink' : 'text-mute'}`}>{f[0] + f.slice(1).toLowerCase()}</button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map(([k, v, hint]) => (
          <div key={k} className="gv-card px-4 py-3">
            <p className="text-[11px] text-mute">{k}{market === 'ALL' ? '' : ` · ${DESK_SYMBOLS[market].code}`}</p>
            <p className="gv-num mt-1 font-display text-xl font-semibold">{v}</p>
            <p className="mt-0.5 text-[11px] text-mute">{hint}</p>
          </div>
        ))}
      </div>

      {data && market === 'ALL' && (data.bySymbol ?? []).some((b) => b.stats.wins + b.stats.losses > 0) && (
        <div className="flex flex-wrap gap-2 text-[11px] text-mute">
          {(data.bySymbol ?? []).filter((b) => b.stats.wins + b.stats.losses > 0).map((b) => (
            <span key={b.symbol} className="gv-chip gv-chip-mute">{b.code}: {b.stats.winRate}% ({b.stats.wins}/{b.stats.wins + b.stats.losses})</span>
          ))}
        </div>
      )}
      {market !== 'ALL' && frames.some((t) => t.wins + t.losses > 0) && (
        <div className="flex flex-wrap gap-2 text-[11px] text-mute">
          {frames.filter((t) => t.wins + t.losses > 0).map((t) => (
            <span key={t.timeframe} className="gv-chip gv-chip-mute">{t.timeframe}: {t.winRate}% ({t.wins}/{t.wins + t.losses})</span>
          ))}
        </div>
      )}

      {memory && memory.buckets.length > 0 && market !== 'ALL' && (
        <div className="gv-card px-4 py-3">
          <p className="text-[11px] text-mute">What the desk has learned · {DESK_SYMBOLS[market].code} · {memory.closed} closed signals</p>
          <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
            {memory.buckets.map((b) => (
              <span key={b.label} className={`gv-chip ${b.weak ? 'gv-chip-down' : b.winRate >= 60 ? 'gv-chip-up' : 'gv-chip-mute'}`}>{b.label}: {b.winRate}% ({b.wins}/{b.wins + b.losses})</span>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-mute">The AI panel sees this record and the last losses before every vote. A condition in red has lost most of the time; a new signal in that condition gets a caution. Groups with fewer than 5 signals are not shown.</p>
        </div>
      )}

      {models.length > 0 && (
        <div className="gv-card px-4 py-3">
          <p className="text-[11px] text-mute">AI models: how each vote turned out{market === 'ALL' ? '' : ` · ${DESK_SYMBOLS[market].code}`}</p>
          <ul className="mt-2 divide-y divide-line text-xs">
            {models.map((m) => (
              <li key={m.label} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-1.5">
                <span className="text-ink">{m.label}{m.model && <span className="ml-1.5 text-[11px] text-mute">{m.model}</span>}</span>
                <span className="gv-num text-mute">
                  Agreed {m.agreed}{m.agreed > 0 && <>: <span className={m.winRate != null && m.winRate >= 50 ? 'text-up' : 'text-down'}>{m.winRate}% won</span> ({m.agreedWins}/{m.agreed})</>}
                  {m.disagreed > 0 && ` · held back ${m.disagreed}, right ${m.disagreedRight}`}
                  {m.noAnswer > 0 && ` · no answer ${m.noAnswer}`}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] text-mute">Counted on published signals that hit a target or the stop. &quot;Held back, right&quot; means the model voted against a signal that then lost.</p>
        </div>
      )}

      {data && (
        <div className="flex items-start gap-2 text-[11px] text-mute">
          <Radio className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand" />
          <div>
            <p>Scanning {data.scanner.timeframes.join(', ')} every minute{data.scanner.lastRunAt ? ` · last check ${new Date(data.scanner.lastRunAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}.</p>
            {scannerNotes.map((n) => <p key={n.symbol}><span className="text-ink">{n.code}</span>{n.strategies ? ` (${n.strategies} ${n.strategies === 1 ? 'strategy' : 'strategies'})` : ''}: {n.note}</p>)}
          </div>
        </div>
      )}

      {isLoading && <p className="flex items-center gap-2 text-sm text-mute"><Loader2 className="h-4 w-4 animate-spin" /> Loading signals</p>}
      {error && !data && <p role="alert" className="text-sm text-down">Could not load signals. Retrying.</p>}

      {data && shown.length === 0 && (
        <div className="gv-card grid place-items-center px-6 py-16 text-center">
          <Crosshair className="h-8 w-8 text-brand" />
          <p className="mt-3 text-sm text-ink">{all.length ? 'Nothing in this filter' : 'No signals yet'}</p>
          <p className="mt-1 max-w-sm text-xs text-mute">{all.length ? 'Pick another filter.' : 'The scanner posts a signal here as soon as the strategies and the AI panel agree. You will hear an alert.'}</p>
          <button type="button" onClick={() => setActiveSection('overview')} className="gv-btn gv-btn-ghost mt-4 h-9 text-[13px]">Open Terminal</button>
        </div>
      )}
      {shown.length > 0 && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{shown.map((r) => <Card key={r.id} r={r} offset={offsetFor(offsets, r.symbol, r.feed)} />)}</div>}

      <p className="text-center text-[11px] text-mute">Results are checked on one-minute candles. If stop loss and target fall in the same minute it counts as a loss. Past results do not guarantee future ones. Analysis only, not financial advice.</p>
    </section>
  );
}
