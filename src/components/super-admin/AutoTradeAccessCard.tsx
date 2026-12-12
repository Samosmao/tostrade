'use client';
import { NumericInput } from '@/components/ui/NumericInput';

import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, PlugZap } from 'lucide-react';

type Access = 'NONE' | 'DEMO' | 'LIVE';
interface Member {
  id: string; name: string; email: string; role: string; active: boolean;
  access: Access; maxLot: number; dailyLossPct: number;
  account: { number: string; server: string; mode: 'DEMO' | 'LIVE'; realPermitted: boolean; autoOn: boolean; online: boolean; riskAccepted: boolean } | null;
}
interface View { users: Member[]; limits: { maxLotCeiling: number }; error?: string }
type Draft = { access: Access; maxLot: number; dailyLossPct: number };

const LABEL: Record<Access, string> = { NONE: 'Off', DEMO: 'Demo only', LIVE: 'Demo and real' };

/** Super admin: grant auto trade per member (off, demo, or demo and real) and set each member's limits. */
export function AutoTradeAccessCard() {
  const [view, setView] = useState<View | null>(null);
  const [draft, setDraft] = useState<Record<string, Draft>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [confirmReal, setConfirmReal] = useState<string | null>(null);

  const accept = (json: View) => {
    setView(json);
    setDraft(Object.fromEntries(json.users.map((u) => [u.id, { access: u.access, maxLot: u.maxLot, dailyLossPct: u.dailyLossPct }])));
  };
  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/super-admin/autotrade-access', { cache: 'no-store' });
      const json = (await res.json().catch(() => null)) as View | null;
      if (res.ok && json?.users) accept(json);
      else setError(json?.error ?? `Could not load auto trade access (HTTP ${res.status}).`);
    } catch { setError('Could not reach the server.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (!saved) return; const t = setTimeout(() => setSaved(null), 2500); return () => clearTimeout(t); }, [saved]);

  async function save(u: Member) {
    const cur = draft[u.id];
    if (!cur) return;
    // Real money for someone else is a decision worth a second tap.
    if (cur.access === 'LIVE' && u.access !== 'LIVE' && confirmReal !== u.id) { setConfirmReal(u.id); return; }
    setConfirmReal(null);
    setBusy(u.id);
    setError('');
    try {
      const res = await fetch('/api/super-admin/autotrade-access', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: u.id, ...cur }) });
      const json = (await res.json().catch(() => null)) as View | null;
      if (res.ok && json?.users) { accept(json); setSaved(u.id); }
      else setError(json?.error ?? 'Could not save.');
    } catch { setError('Could not reach the server. Nothing was changed.'); } finally { setBusy(null); }
  }

  return (
    <div className="gv-card overflow-hidden" data-testid="super-admin-autotrade-access-card">
      <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
        <h3 className="flex items-center gap-2 font-display text-sm font-semibold"><PlugZap className="h-4 w-4 text-brand" /> Auto trade access</h3>
        {!view && !error && <Loader2 className="h-4 w-4 animate-spin text-mute" />}
      </div>
      <p className="px-5 pt-4 text-xs leading-relaxed text-mute">Nobody can auto trade until you turn it on for them here. &quot;Demo only&quot; lets a member connect an MT5 demo account. &quot;Demo and real&quot; also lets them connect a real-money account: they must then accept the real-money notice on their Settings page and switch on &quot;Allow real account&quot; in the EA. Max lot and the daily loss limit apply to every trade the desk sends for that member.</p>
      <ul className="divide-y divide-line">
        {(view?.users ?? []).map((u) => {
          const cur = draft[u.id] ?? { access: u.access, maxLot: u.maxLot, dailyLossPct: u.dailyLossPct };
          const changed = cur.access !== u.access || cur.maxLot !== u.maxLot || cur.dailyLossPct !== u.dailyLossPct;
          const set = (patch: Partial<Draft>) => { setConfirmReal(null); setDraft((d) => ({ ...d, [u.id]: { ...cur, ...patch } })); };
          return (
            <li key={u.id} className="grid gap-3 px-5 py-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,2fr)] lg:items-end">
              <div className="min-w-0">
                <p className="truncate text-sm text-ink">{u.name} <span className="text-xs text-mute">· {u.role.replace('_', ' ').toLowerCase()}{u.active ? '' : ' · inactive'}</span></p>
                <p className="truncate text-xs text-mute">{u.email}</p>
                <p className="mt-1 flex flex-wrap gap-1.5 text-[11px]">
                  {u.account ? (
                    <>
                      <span className={`gv-chip ${u.account.mode === 'LIVE' ? 'gv-chip-down' : 'gv-chip-mute'}`}>{u.account.mode === 'LIVE' ? 'REAL' : 'Demo'} {u.account.number}</span>
                      <span className={`gv-chip ${u.account.online ? 'gv-chip-up' : 'gv-chip-mute'}`}>EA {u.account.online ? 'connected' : 'offline'}</span>
                      {u.account.autoOn && <span className="gv-chip gv-chip-brand">Auto on</span>}
                      {u.account.mode === 'LIVE' && <span className="gv-chip gv-chip-mute">{u.account.realPermitted ? 'Real trading active' : u.account.riskAccepted ? 'Real: waiting for access' : 'Real: notice not accepted'}</span>}
                    </>
                  ) : <span className="gv-chip gv-chip-mute">No MT5 account connected</span>}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1.3fr_1fr_1fr_auto] sm:items-end">
                <label className="col-span-2 block text-[11px] text-mute sm:col-span-1">Access
                  <select className="gv-input mt-1" value={cur.access} onChange={(e) => set({ access: e.target.value as Access })}>
                    {(['NONE', 'DEMO', 'LIVE'] as Access[]).map((a) => <option key={a} value={a}>{LABEL[a]}</option>)}
                  </select></label>
                <label className="block text-[11px] text-mute">Max lot
                  <NumericInput className="gv-input mt-1" step="0.01" min={0.01} max={view?.limits.maxLotCeiling ?? 5} value={cur.maxLot} onValueChange={(v) => set({ maxLot: v })} /></label>
                <label className="block text-[11px] text-mute">Daily loss limit %
                  <NumericInput className="gv-input mt-1" step="0.5" min={0.5} max={50} value={cur.dailyLossPct} onValueChange={(v) => set({ dailyLossPct: v })} /></label>
                <button type="button" disabled={busy !== null || !changed} onClick={() => void save(u)}
                  className={`gv-btn col-span-2 h-10 px-4 text-[13px] sm:col-span-1 ${confirmReal === u.id ? 'gv-btn-danger' : 'gv-btn-primary'}`}>
                  {busy === u.id ? <Loader2 className="h-4 w-4 animate-spin" /> : null} {confirmReal === u.id ? 'Confirm real money' : 'Save'}
                </button>
              </div>
              {confirmReal === u.id && <p className="text-[11px] text-down lg:col-span-2">This lets {u.name} trade a real-money account with the desk&apos;s signals. Losses are real and can be larger than one stop when the market gaps. Tap &quot;Confirm real money&quot; to go ahead.</p>}
              {saved === u.id && <p role="status" className="text-[11px] text-up lg:col-span-2">Saved.</p>}
            </li>
          );
        })}
      </ul>
      {error && <p role="alert" className="border-t border-line px-5 py-3 text-xs text-down">{error}</p>}
      <p className="border-t border-line px-5 py-3 text-[11px] leading-relaxed text-mute">Setting a member to Off stops new trades at once and cancels anything waiting; trades already open keep their stop and target in MT5. When a member&apos;s account is down by the daily loss limit since its first reading of the day (Cambodia time), no new trade is sent until the next day. These limits reduce losses; they cannot rule them out.</p>
    </div>
  );
}
