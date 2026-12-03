'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, PlugZap, Trash2 } from 'lucide-react';

interface View {
  configured: boolean;
  enabled: boolean;
  keyLastFour: string;
  accountId: string;
  gatewayHost: string;
  lastTestStatus: string;
  lastTestDetail: string;
  lastTestedAt: number | null;
  feeds: Array<{ symbol: string; code: string; feed: 'binance' | 'exness'; instrument: string | null }>;
  runtime: { lastOkAt: number | null; lastError: string; pausedUntil: number | null; streaming: boolean };
  error?: string;
}

/** Super admin: use the broker's own prices (Exness, read-only key) instead of the Binance contract. */
export function ExnessFeedCard() {
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [form, setForm] = useState({ apiKey: '', secret: '', accountId: '', gatewayHost: '' });

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/super-admin/exness-feed', { cache: 'no-store' });
      const json = (await res.json().catch(() => null)) as View | null;
      if (res.ok && json) {
        setView(json);
        setForm((f) => ({ ...f, accountId: f.accountId || json.accountId, gatewayHost: f.gatewayHost || json.gatewayHost }));
      } else setError(json?.error ?? `Could not load (HTTP ${res.status}).`);
    } catch { setError('Could not reach the server.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function save(enabled: boolean) {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/super-admin/exness-feed', { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: form.apiKey || undefined, secret: form.secret || undefined, accountId: form.accountId, gatewayHost: form.gatewayHost || undefined, enabled }) });
      const json = (await res.json().catch(() => null)) as View | null;
      if (json?.feeds) setView(json);
      if (!res.ok) setError(json?.error ?? 'Could not save.');
      // Typed secrets leave the page as soon as the server has them.
      else setForm((f) => ({ ...f, apiKey: '', secret: '' }));
    } catch { setError('Could not reach the server. Nothing was changed.'); } finally { setBusy(false); }
  }

  async function remove() {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/super-admin/exness-feed', { method: 'DELETE' });
      const json = (await res.json().catch(() => null)) as View | null;
      if (res.ok && json) { setView(json); setForm({ apiKey: '', secret: '', accountId: '', gatewayHost: json.gatewayHost }); }
      else setError(json?.error ?? 'Could not remove.');
    } catch { setError('Could not reach the server.'); } finally { setBusy(false); setConfirmRemove(false); }
  }

  const tested = view?.lastTestStatus === 'PASSED' ? 'gv-chip-up' : view?.lastTestStatus === 'FAILED' ? 'gv-chip-down' : 'gv-chip-mute';

  return (
    <div className="gv-card overflow-hidden" data-testid="super-admin-exness-feed-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3.5">
        <h3 className="flex items-center gap-2 font-display text-sm font-semibold"><PlugZap className="h-4 w-4 text-brand" /> Price feed · Exness</h3>
        <div className="flex flex-wrap gap-1.5">
          {!view && !error && <Loader2 className="h-4 w-4 animate-spin text-mute" />}
          {view?.feeds.map((f) => <span key={f.symbol} className={`gv-chip ${f.feed === 'exness' ? 'gv-chip-up' : 'gv-chip-mute'}`} title={f.instrument ?? undefined}>{f.code}: {f.feed === 'exness' ? 'Exness' : 'Binance'}</span>)}
        </div>
      </div>

      <div className="space-y-4 px-5 py-4">
        <p className="text-xs leading-relaxed text-mute">Chart, live price and signals use your broker&apos;s own prices, so levels match MT5 with no offset. Create the key in Exness with <span className="text-ink">Trading: Read-only</span> only. Do not tick Transfers or Partnership. If Exness stops answering, the site switches to the Binance feed by itself.</p>

        {view?.configured && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="gv-chip gv-chip-mute">Key ····{view.keyLastFour}</span>
            <span className="gv-chip gv-chip-mute">Account {view.accountId}</span>
            <span className={`gv-chip ${tested}`}>Test {view.lastTestStatus.toLowerCase()}</span>
            <span className={`gv-chip ${view.enabled ? 'gv-chip-up' : 'gv-chip-mute'}`}>{view.enabled ? 'On' : 'Off'}</span>
            {view.enabled && <span className={`gv-chip ${view.runtime.streaming ? 'gv-chip-up' : 'gv-chip-mute'}`}>{view.runtime.streaming ? 'Ticks streaming' : 'No tick stream now'}</span>}
          </div>
        )}
        {view?.lastTestDetail && <p className="rounded-lg bg-raised px-3 py-2 text-[11px] leading-relaxed text-mute">{view.lastTestDetail}</p>}
        {view?.runtime.pausedUntil && <p className="text-xs text-warn">Exness failed several times in a row, so Binance is standing in until {new Date(view.runtime.pausedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. Last error: {view.runtime.lastError}</p>}

        <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void save(true); }} autoComplete="off">
          <label className="block"><span className="gv-label">API key{view?.configured ? ' (leave empty to keep the saved one)' : ''}</span>
            <input className="gv-input mt-1 font-mono text-xs" value={form.apiKey} onChange={(e) => setForm({ ...form, apiKey: e.target.value })} placeholder="exnsk-…" autoComplete="off" spellCheck={false} /></label>
          <label className="block"><span className="gv-label">Secret key{view?.configured ? ' (leave empty to keep)' : ''}</span>
            <input className="gv-input mt-1 font-mono text-xs" type="password" value={form.secret} onChange={(e) => setForm({ ...form, secret: e.target.value })} placeholder="128 characters, shown once by Exness" autoComplete="new-password" spellCheck={false} /></label>
          <label className="block"><span className="gv-label">Trading account ID</span>
            <input className="gv-input mt-1 font-mono text-xs" inputMode="numeric" value={form.accountId} onChange={(e) => setForm({ ...form, accountId: e.target.value.replace(/\D/g, '') })} placeholder="the account picked for the key" required /></label>
          <label className="block"><span className="gv-label">API host (DNS widget in Key Management)</span>
            <input className="gv-input mt-1 font-mono text-xs" value={form.gatewayHost} onChange={(e) => setForm({ ...form, gatewayHost: e.target.value })} placeholder="https://api.exness.com" spellCheck={false} /></label>
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <button type="submit" disabled={busy} className="gv-btn gv-btn-primary h-10 px-4 text-[13px]">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Test and switch on</button>
            {view?.configured && view.enabled && <button type="button" disabled={busy} onClick={() => void save(false)} className="gv-btn gv-btn-ghost h-10 px-3 text-[13px]">Switch off (use Binance)</button>}
            {view?.configured && (
              <button type="button" disabled={busy} onClick={() => (confirmRemove ? void remove() : setConfirmRemove(true))} className={`gv-btn h-10 px-3 text-[13px] ${confirmRemove ? 'gv-btn-danger' : 'gv-btn-ghost'}`}>
                <Trash2 className="h-3.5 w-3.5" /> {confirmRemove ? 'Remove the key for good?' : 'Remove key'}
              </button>
            )}
          </div>
        </form>
        {error && <p role="alert" className="text-xs text-down">{error}</p>}
        <p className="text-[11px] leading-relaxed text-mute">The secret is stored encrypted on the server and is never shown again. In Exness, restrict the key to this server&apos;s IP address. Signals opened on one feed are always scored on that same feed.</p>
      </div>
    </div>
  );
}
