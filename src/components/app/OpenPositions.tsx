'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';

interface Position { id: string; code: string; side: 'BUY' | 'SELL'; lots: number; entry: number | null; price: number | null; profit: number | null; stopLoss: number | null; takeProfit: number | null; openTime: number; test: boolean }
interface Live { positions: Position[]; total: number | null }

const money = (v: number) => `${v >= 0 ? '+' : '−'}$${Math.abs(v).toFixed(2)}`;
const px = (v: number | null) => (v == null ? '—' : v.toFixed(2));

/** Open auto trade positions with their result every second, and a one-tap close. */
export function OpenPositions({ onClosed }: { onClosed?: () => void }) {
  const [live, setLive] = useState<Live | null>(null);
  const [closing, setClosing] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');
  const busy = useRef(false);

  const load = useCallback(async () => {
    // One request at a time, and none while the app is in the background.
    if (busy.current || document.visibilityState !== 'visible') return;
    busy.current = true;
    try {
      const res = await fetch('/api/autotrade/live', { cache: 'no-store' });
      if (res.ok) {
        const json = (await res.json()) as Live;
        setLive(json);
        // A position that has left the list is closed: drop its "closing" mark.
        setClosing((c) => { const open = new Set(json.positions.map((p) => p.id)); const next = new Set([...c].filter((id) => open.has(id))); return next.size === c.size ? c : next; });
      }
    } catch { /* keep the last figures; the next second retries */ } finally { busy.current = false; }
  }, []);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 1000);
    return () => clearInterval(t);
  }, [load]);

  async function close(id: string) {
    setError('');
    setClosing((c) => new Set(c).add(id === 'all' ? '*' : id));
    try {
      const res = await fetch('/api/autotrade/live', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
      const json = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) { setError(json?.error ?? 'Could not close.'); setClosing(new Set()); return; }
      // The broker has the order; the list and the history catch up within a few seconds.
      setTimeout(() => { setClosing((c) => { const n = new Set(c); n.delete('*'); return n; }); onClosed?.(); }, 6000);
    } catch { setError('Could not reach the server.'); setClosing(new Set()); }
  }

  const positions = live?.positions ?? [];
  if (!positions.length) return error ? <p role="alert" className="text-sm text-down">{error}</p> : null;
  const all = closing.has('*');

  return (
    <div className="gv-card overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div>
          <p className="text-[11px] text-mute">Open now · {positions.length}</p>
          <p className={`gv-num font-display text-xl font-semibold transition-colors ${live?.total == null ? 'text-mute' : live.total >= 0 ? 'text-up' : 'text-down'}`}>{live?.total == null ? '—' : money(live.total)}</p>
        </div>
        {positions.length > 1 && (
          <button type="button" disabled={all} onClick={() => void close('all')} className="gv-btn gv-btn-ghost h-9 border border-down/40 px-3 text-xs text-down disabled:opacity-60">
            {all ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Close all
          </button>
        )}
      </div>
      <ul className="divide-y divide-line">
        {positions.map((p) => {
          const wait = all || closing.has(p.id);
          return (
            <li key={p.id} className={`flex items-center gap-3 px-4 py-3 transition-opacity ${wait ? 'opacity-60' : ''}`}>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm">
                  <span className="font-medium text-ink">{p.code}</span>
                  <span className={`ml-1.5 ${p.side === 'BUY' ? 'text-up' : 'text-down'}`}>{p.side.toLowerCase()} {p.lots.toFixed(2)}</span>
                  {p.test && <span className="ml-1.5 text-[11px] text-mute">· test</span>}
                </p>
                <p className="gv-num mt-0.5 font-mono text-xs text-mute">{px(p.entry)} → {px(p.price)}</p>
                <p className="gv-num mt-0.5 font-mono text-[11px] text-mute">SL {px(p.stopLoss)} · TP {px(p.takeProfit)}</p>
              </div>
              <p className={`gv-num shrink-0 font-mono text-base font-semibold transition-colors ${p.profit == null ? 'text-mute' : p.profit >= 0 ? 'text-up' : 'text-down'}`}>{p.profit == null ? '…' : money(p.profit)}</p>
              <button type="button" disabled={wait} onClick={() => void close(p.id)} aria-label={`Close ${p.code} ${p.side}`}
                className="grid h-10 shrink-0 place-items-center rounded-lg border border-line px-3 text-xs font-medium text-ink active:scale-95 disabled:opacity-60">
                {wait ? <Loader2 className="h-4 w-4 animate-spin" /> : <span className="flex items-center gap-1"><X className="h-3.5 w-3.5" /> Close</span>}
              </button>
            </li>
          );
        })}
      </ul>
      {error && <p role="alert" className="border-t border-line px-4 py-2 text-xs text-down">{error}</p>}
    </div>
  );
}
