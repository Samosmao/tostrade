'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { KeyRound, Loader2, RefreshCw, Unlink } from 'lucide-react';

interface View {
  access?: 'NONE' | 'DEMO' | 'LIVE';
  linked: boolean;
  keyLast4?: string;
  accountId?: string;
  accountName?: string;
  currency?: string;
  instruments?: { gold: string | null; bitcoin: string | null };
  account?: { balance: number; equity: number; usedMargin: number; positions: number } | null;
  checkedAt?: number | null;
  error?: string | null;
}

/** Link an Exness account by API key: no PC, no MT5, no EA. This step reads the account; it does not trade yet. */
export function ExnessLinkCard() {
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ apiKey: '', secret: '', accountId: '' });
  const [confirmUnlink, setConfirmUnlink] = useState(false);

  const load = useCallback(async (live: boolean) => {
    try {
      const res = await fetch(`/api/autotrade/exness${live ? '?live=1' : ''}`, { cache: 'no-store' });
      const json = (await res.json().catch(() => null)) as View | null;
      if (res.ok && json) setView(json);
    } catch { /* keep the last view */ }
  }, []);
  useEffect(() => { void load(true); }, [load]);
  useEffect(() => { if (!confirmUnlink) return; const t = setTimeout(() => setConfirmUnlink(false), 4000); return () => clearTimeout(t); }, [confirmUnlink]);

  async function send(method: 'POST' | 'DELETE', payload?: Record<string, unknown>) {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/autotrade/exness', { method, headers: { 'Content-Type': 'application/json' }, ...(payload ? { body: JSON.stringify(payload) } : {}) });
      const json = (await res.json().catch(() => null)) as (View & { error?: string }) | null;
      if (!res.ok) { setError(json?.error ?? 'Request failed.'); return; }
      if (json) setView(json);
      setForm({ apiKey: '', secret: '', accountId: '' }); // the secret never stays in the page
    } catch { setError('Could not reach the server.'); } finally { setBusy(false); }
  }

  if (!view || view.access === 'NONE') return null;
  const acct = view.account;

  return (
    <div className="gv-card space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-display text-sm font-semibold"><KeyRound className="h-4 w-4 text-brand" /> Exness account by API key <span className="gv-chip gv-chip-mute">no PC needed</span></h2>
        {view.linked && <span className={`gv-chip ${view.error ? 'gv-chip-down' : 'gv-chip-up'}`}>{view.error ? 'Not reachable' : 'Linked'}</span>}
      </div>
      <p className="text-xs leading-relaxed text-mute">Link your Exness account with an API key instead of running MT5 and the EA on a PC. Once linked, the Auto trade card above works on this account: the server places and follows the trades itself. It only ever touches trades it opened; your own manual trades are left alone.</p>
      {error && <p role="alert" className="text-xs text-down">{error}</p>}

      {!view.linked ? (
        <>
          <ol className="list-decimal space-y-1 pl-5 text-xs leading-relaxed text-mute">
            <li>In your Exness Personal Area open API key management and create a key for the account you want to use.</li>
            <li>Scope: <span className="text-ink">Trading, Full access</span>. Leave <span className="text-ink">Transfers</span> and <span className="text-ink">Partnership</span> unticked, so the key can never move money out.</li>
            <li>Allowed IP: <span className="gv-num font-mono text-ink">213.35.105.85</span>, so the key works only from this server.</li>
            <li>Paste the key, the secret (shown once by Exness) and the account number below.</li>
          </ol>
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void send('POST', form); }}>
            <label className="block"><span className="gv-label">API key</span>
              <input className="gv-input mt-1 font-mono text-[12px]" autoComplete="off" spellCheck={false} value={form.apiKey} onChange={(e) => setForm({ ...form, apiKey: e.target.value })} required /></label>
            <label className="block"><span className="gv-label">Account number</span>
              <input className="gv-input mt-1" inputMode="numeric" autoComplete="off" value={form.accountId} onChange={(e) => setForm({ ...form, accountId: e.target.value })} placeholder="e.g. 152706877" required /></label>
            <label className="block sm:col-span-2"><span className="gv-label">Secret key</span>
              <input className="gv-input mt-1 font-mono text-[12px]" type="password" autoComplete="off" spellCheck={false} value={form.secret} onChange={(e) => setForm({ ...form, secret: e.target.value })} required /></label>
            <button type="submit" disabled={busy} className="gv-btn gv-btn-primary h-10 px-4 text-[13px] sm:col-span-2">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Test and link</button>
          </form>
          <p className="text-[11px] leading-relaxed text-mute">The secret is stored encrypted on the server and is never shown again or written to logs. You can remove the link here at any time, and you can delete the key in Exness to cut it off completely.</p>
        </>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
            {[['Account', `${view.accountId ?? ''}${view.accountName ? ` · ${view.accountName}` : ''}`], ['Balance', acct ? `${acct.balance.toFixed(2)} ${view.currency ?? ''}` : '—'], ['Equity', acct ? acct.equity.toFixed(2) : '—'], ['Open positions', acct ? String(acct.positions) : '—']].map(([k, v]) => (
              <div key={k} className="rounded-lg bg-raised px-3 py-2"><p className="text-mute">{k}</p><p className="gv-num mt-0.5 truncate font-mono text-sm text-ink">{v}</p></div>
            ))}
          </div>
          <p className="text-[11px] text-mute">Key ending {view.keyLast4} · gold as <span className="text-ink">{view.instruments?.gold ?? 'not found on this account'}</span> · bitcoin as <span className="text-ink">{view.instruments?.bitcoin ?? 'not found on this account'}</span>{view.checkedAt ? ` · checked ${new Date(view.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}</p>
          {view.error && <p role="alert" className="rounded-lg border border-down/40 bg-down/[0.06] px-3 py-2 text-xs text-down">{view.error}</p>}
          <p className="rounded-lg border border-line bg-raised px-3 py-2 text-[11px] leading-relaxed text-mute">Exness does not tell the server whether an account is demo or real, so a linked account is treated as a real one: trading it will need the admin&apos;s &quot;Demo and real&quot; permission and your acceptance of the real-money notice.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => void load(true)} className="gv-btn gv-btn-ghost h-9 px-3 text-xs"><RefreshCw className="h-3.5 w-3.5" /> Refresh</button>
            <button type="button" disabled={busy} onClick={() => { if (confirmUnlink) { setConfirmUnlink(false); void send('DELETE'); } else setConfirmUnlink(true); }}
              className={`gv-btn h-9 px-3 text-xs ${confirmUnlink ? 'gv-btn-danger' : 'gv-btn-ghost'}`}><Unlink className="h-3.5 w-3.5" /> {confirmUnlink ? 'Remove the key from this server?' : 'Unlink'}</button>
          </div>
        </>
      )}
    </div>
  );
}
