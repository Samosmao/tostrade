'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CandlestickChart, Loader2 } from 'lucide-react';

interface Market { symbol: string; code: string; name: string; enabled: boolean }

/** Super admin switch for each market. Off means hidden for every member, no new signals and no auto trades on it. */
export function MarketsCard() {
  const [markets, setMarkets] = useState<Market[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/super-admin/markets', { cache: 'no-store' });
      const json = (await res.json().catch(() => null)) as { markets?: Market[]; error?: string } | null;
      if (res.ok && json?.markets) setMarkets(json.markets);
      else setError(json?.error ?? `Could not load markets (HTTP ${res.status}).`);
    } catch { setError('Could not reach the server.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function toggle(m: Market) {
    setBusy(m.symbol);
    setError('');
    try {
      const res = await fetch('/api/super-admin/markets', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ symbol: m.symbol, enabled: !m.enabled }) });
      const json = (await res.json().catch(() => null)) as { markets?: Market[]; error?: string } | null;
      // The switch moves only after the server has saved it.
      if (json?.markets) setMarkets(json.markets);
      if (!res.ok) setError(json?.error ?? 'Could not save. Try again.');
    } catch { setError('Could not reach the server. Nothing was changed.'); } finally { setBusy(null); }
  }

  return (
    <div className="gv-card overflow-hidden" data-testid="super-admin-markets-card">
      <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
        <h3 className="flex items-center gap-2 font-display text-sm font-semibold"><CandlestickChart className="h-4 w-4 text-brand" /> Markets on the website</h3>
        {!markets && !error && <Loader2 className="h-4 w-4 animate-spin text-mute" />}
      </div>
      <div className="divide-y divide-line">
        {(markets ?? []).map((m) => (
          <div key={m.symbol} className="flex items-center justify-between gap-4 px-5 py-3 text-sm">
            <div className="min-w-0">
              <div className="font-medium">{m.code}</div>
              <div className="truncate text-[11px] text-mute">{m.name} · {m.enabled ? 'Shown to members, scanned for signals' : 'Hidden from members, no new signals, no auto trades'}</div>
            </div>
            <button type="button" role="switch" aria-checked={m.enabled} aria-label={`${m.code} ${m.enabled ? 'on' : 'off'}`} disabled={busy !== null} onClick={() => void toggle(m)}
              className={`relative h-6 w-11 shrink-0 rounded-full transition ${m.enabled ? 'bg-up' : 'bg-line'} ${busy === m.symbol ? 'opacity-60' : ''}`}>
              <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${m.enabled ? 'left-[22px]' : 'left-0.5'}`} />
            </button>
          </div>
        ))}
      </div>
      {error && <p role="alert" className="border-t border-line px-5 py-3 text-xs text-down">{error}</p>}
      <p className="border-t border-line px-5 py-3 text-[11px] leading-relaxed text-mute">Members see the change within about 15 seconds. Signals already running on a market you switch off are still scored to their result. At least one market stays on.</p>
    </div>
  );
}
