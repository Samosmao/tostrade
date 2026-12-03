'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpen, Loader2, RefreshCw } from 'lucide-react';
import { OpenPositions } from './OpenPositions';

interface Row {
  id: string;
  code: string;
  side: 'BUY' | 'SELL';
  lots: number;
  openTime: number;
  openPrice: number | null;
  closeTime: number | null;
  closePrice: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  profit: number | null;
  status: 'OPEN' | 'CLOSED';
  result: 'TP' | 'SL' | 'BE' | 'MANUAL' | null;
  test: boolean;
}
interface Summary { closed: number; wins: number; losses: number; winRate: number | null; net: number; today: number; profitFactor: number | null; open: number; pending: number }
interface Data { linked: boolean; rows: Row[]; summary: Summary; error?: string }

const PERIODS: Array<[number, string]> = [[1, 'Today'], [7, '7 days'], [30, '30 days'], [90, '90 days']];
const RESULT: Record<string, [string, string]> = { TP: ['TP', 'gv-chip-up'], SL: ['SL', 'gv-chip-down'], BE: ['Entry', 'gv-chip-mute'], MANUAL: ['Closed', 'gv-chip-mute'] };

const money = (v: number) => `${v >= 0 ? '+' : '−'}$${Math.abs(v).toFixed(2)}`;
const px = (v: number | null) => (v == null ? '—' : v.toFixed(2));
const time = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const dayLabel = (ms: number) => {
  const d = new Date(ms);
  if (d.toDateString() === new Date().toDateString()) return 'Today';
  if (d.toDateString() === new Date(Date.now() - 86_400_000).toDateString()) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
};
const held = (r: Row) => {
  if (!r.closeTime) return '';
  const m = Math.max(1, Math.round((r.closeTime - r.openTime) / 60_000));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

/** Auto trade history from the member's Exness account, laid out like the MT5 history tab. */
export function JournalView() {
  const [days, setDays] = useState(7);
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/autotrade/journal?days=${days}`, { cache: 'no-store' });
      const json = (await res.json().catch(() => null)) as Data | null;
      if (res.ok && json) { setData(json); setError(''); } else setError(json?.error ?? 'Could not load the journal.');
    } catch {
      setError('Could not reach the server.');
    } finally {
      setLoading(false);
    }
  }, [days]);
  useEffect(() => { void load(); }, [load]);

  const groups = useMemo(() => {
    const rows = (data?.rows ?? []).filter((r) => days !== 1 || new Date(r.closeTime ?? r.openTime).toDateString() === new Date().toDateString());
    const out: Array<{ day: string; rows: Row[]; net: number }> = [];
    for (const r of rows) {
      const day = dayLabel(r.closeTime ?? r.openTime);
      const last = out[out.length - 1];
      const g = last && last.day === day ? last : (out.push({ day, rows: [], net: 0 }), out[out.length - 1]!);
      g.rows.push(r);
      if (r.profit != null && !r.test) g.net += r.profit;
    }
    return out;
  }, [data, days]);

  const s = data?.summary;
  const stats: Array<[string, string, string?]> = [
    ['Net P/L', s && s.closed ? money(s.net) : '—', s && s.net < 0 ? 'text-down' : 'text-up'],
    ['Today', s && s.closed ? money(s.today) : '—', s && s.today < 0 ? 'text-down' : 'text-up'],
    ['Win rate', s?.winRate != null ? `${s.winRate}%` : '—'],
    ['Trades', s ? `${s.closed}${s.closed ? ` · ${s.wins}W ${s.losses}L` : ''}` : '—'],
  ];

  return (
    <section aria-label="Journal" className="mx-auto max-w-3xl space-y-4">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-semibold">Journal</h1>
          <p className="text-xs text-mute">Auto trades on your Exness account.</p>
        </div>
        <button type="button" onClick={() => void load()} aria-label="Refresh" className="gv-btn gv-btn-ghost h-9 w-9 p-0"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /></button>
      </div>

      <OpenPositions onClosed={() => void load()} />

      <div role="group" aria-label="Period" className="flex gap-1.5">
        {PERIODS.map(([d, label]) => (
          <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}
            className={`rounded-full border px-3.5 py-1.5 text-xs font-medium ${days === d ? 'border-brand/50 bg-brand/15 text-brand' : 'border-line text-mute hover:text-ink'}`}>{label}</button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {stats.map(([k, v, tone]) => (
          <div key={k} className="gv-card px-4 py-3">
            <p className="text-[11px] text-mute">{k}</p>
            <p className={`gv-num mt-1 font-display text-lg font-semibold ${v === '—' ? '' : tone ?? 'text-ink'}`}>{v}</p>
          </div>
        ))}
      </div>
      {s && (s.open > 0 || s.pending > 0 || s.profitFactor != null) && (
        <p className="text-[11px] text-mute">
          {s.open > 0 ? `${s.open} open now · ` : ''}{s.profitFactor != null ? `Profit factor ${s.profitFactor} · ` : ''}{s.pending > 0 ? `${s.pending} result${s.pending === 1 ? '' : 's'} syncing` : ''}
        </p>
      )}
      {error && <p role="alert" className="text-sm text-down">{error}</p>}

      {loading && !data ? (
        <p className="flex items-center gap-2 text-sm text-mute"><Loader2 className="h-4 w-4 animate-spin" /> Loading</p>
      ) : !data?.linked ? (
        <Empty text="Link your Exness account in Settings to start auto trading." />
      ) : groups.length === 0 ? (
        <Empty text="No trades in this period." />
      ) : (
        <div className="gv-card overflow-hidden">
          {groups.map((g) => (
            <div key={g.day}>
              <div className="flex items-center justify-between border-b border-line bg-raised/70 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-mute">
                <span>{g.day}</span>
                <span className={`gv-num font-mono normal-case tracking-normal ${g.net < 0 ? 'text-down' : 'text-up'}`}>{money(g.net)}</span>
              </div>
              <ul className="divide-y divide-line">
                {g.rows.map((r) => (
                  <li key={r.id} className="px-4 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm">
                          <span className="font-medium text-ink">{r.code}</span>
                          <span className={`ml-1.5 ${r.side === 'BUY' ? 'text-up' : 'text-down'}`}>{r.side.toLowerCase()} {r.lots.toFixed(2)}</span>
                          {r.test && <span className="ml-1.5 text-[11px] text-mute">· test</span>}
                        </p>
                        <p className="gv-num mt-0.5 font-mono text-xs text-mute">{px(r.openPrice)} → {r.status === 'OPEN' ? 'open' : px(r.closePrice)}</p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className={`gv-num font-mono text-sm font-semibold ${r.profit == null ? 'text-mute' : r.profit >= 0 ? 'text-up' : 'text-down'}`}>{r.profit == null ? (r.status === 'OPEN' ? 'open' : '…') : money(r.profit)}</p>
                        {r.result && <span className={`gv-chip mt-1 ${RESULT[r.result]![1]}`}>{RESULT[r.result]![0]}</span>}
                      </div>
                    </div>
                    <p className="gv-num mt-1 font-mono text-[11px] text-mute">
                      {time(r.openTime)}{r.closeTime ? ` → ${time(r.closeTime)} · ${held(r)}` : ''}{r.stopLoss != null ? ` · SL ${px(r.stopLoss)}` : ''}{r.takeProfit != null ? ` · TP ${px(r.takeProfit)}` : ''}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      <p className="text-[11px] text-mute">Profit includes commission. Test trades are excluded from totals.</p>
    </section>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="gv-card grid place-items-center px-6 py-14 text-center">
      <BookOpen className="h-8 w-8 text-brand" />
      <p className="mt-3 max-w-sm text-sm text-mute">{text}</p>
    </div>
  );
}
