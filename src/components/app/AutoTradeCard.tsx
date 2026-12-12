'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, Loader2, OctagonX, PlugZap } from 'lucide-react';
import { useAppStore } from '@/lib/store/useAppStore';

interface View {
  connected: boolean;
  via?: 'EXNESS_API';
  canTest?: boolean;
  waiting?: string | null;
  live?: Array<{ id: string; code: string; side: string; lots: number; entry: number | null; price: number | null; profit: number | null; stopLoss: number | null; takeProfit: number | null; test: boolean }>;
  access?: 'NONE' | 'DEMO' | 'LIVE';
  accountMode?: 'DEMO' | 'LIVE';
  limits?: { maxLot: number; dailyLossPct: number };
  riskAccepted?: boolean;
  blocked?: string | null;
  haltedToday?: boolean;
  dayLossPct?: number | null;
  account?: { accountNumber: string; serverName: string; currency?: string; isCent?: boolean };
  status?: { balance?: number; equity?: number; positions?: number; profit?: number };
  markets?: Array<{ symbol: string; code: string }>;
  setting?: { mode: 'OFF' | 'AUTO'; symbols: string[]; timeframes: string[]; sizingMode: 'FIXED' | 'RISK'; fixedLot: number; btcFixedLot: number; riskPct: number; maxSpread: number; btcMaxSpread: number; targetMode: 'SIGNAL' | 'FIXED'; fixedTp: number; fixedSl: number; closing: boolean };
  error?: string;
}

/** Auto trade on the member's Exness account linked by API key (Exness account card below). */
export function AutoTradeCard() {
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const showToast = useCallback((kind: 'ok' | 'err', text: string) => { setToast({ kind, text }); }, []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 2000); return () => clearTimeout(t); }, [toast]);
  const [draft, setDraft] = useState<NonNullable<View['setting']> | null>(null);
  const [confirmStop, setConfirmStop] = useState(false);
  const openJournal = () => useAppStore.getState().setActiveSection?.('journal' as never);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/autotrade', { cache: 'no-store' });
      const json = (await res.json()) as View;
      if (res.ok) setView(json);
      else setError(json.error ?? 'Could not load auto trade.');
    } catch { /* keep the last view; the next poll retries */ }
  }, []);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [load]);
  // The form starts from saved settings once, then belongs to the user until saved.
  useEffect(() => { if (view?.setting && !draft) setDraft(view.setting); }, [view, draft]);
  useEffect(() => { if (!confirmStop) return; const t = setTimeout(() => setConfirmStop(false), 4000); return () => clearTimeout(t); }, [confirmStop]);

  async function post(payload: Record<string, unknown>) {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/autotrade', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const json = (await res.json()) as View;
      if (!res.ok) {
        const msg = json.error ?? 'Request failed.';
        setError(msg);
        showToast('err', msg);
        return;
      }
      setView(json);
      if (json.setting) setDraft(json.setting);
      const act = String(payload.action ?? '');
      const okMsg = act === 'save' ? 'Settings saved.' : act === 'stop' ? 'Auto trade stopped. Closing open trades.' : act === 'testTrade' ? 'Test order queued.' : act === 'acceptRisk' ? 'Account risk acknowledged.' : 'Updated.';
      showToast('ok', okMsg);
    } catch {
      setError('Could not reach the server.');
      showToast('err', 'Could not reach the server.');
    } finally {
      setBusy(false);
    }
  }

  if (!view) return <div className="gv-card flex items-center gap-2 p-5 text-sm text-mute"><Loader2 className="h-4 w-4 animate-spin" /> Loading auto trade</div>;

  if (view.access === 'NONE') {
    return (
      <div className="gv-card flex items-start gap-3 p-5">
        <PlugZap className="mt-0.5 h-5 w-5 shrink-0 text-brand" />
        <div>
          <p className="text-sm text-ink">Auto trade</p>
          <p className="mt-1 text-xs leading-relaxed text-mute">Auto trade is not enabled for your account. The admin turns it on per member.</p>
          <button type="button" disabled={busy} onClick={() => void post({ action: 'stop' })} className="mt-3 text-[11px] text-mute underline hover:text-ink">I had auto trade before: close my open auto trades</button>
          {error && <p role="alert" className="mt-2 text-xs text-down">{error}</p>}
        </div>
      </div>
    );
  }

  if (!view.connected || !draft) {
    return (
      <div className="gv-card flex items-start gap-3 p-5">
        <PlugZap className="mt-0.5 h-5 w-5 shrink-0 text-brand" />
        <div>
          <p className="text-sm text-ink">Auto trade</p>
          <p className="mt-1 text-xs leading-relaxed text-mute">Link your Exness account with an API key in the <span className="text-ink">Exness account</span> card below. No PC or MT5 needed: the server places the trades. Then choose your markets and lot here.</p>
          {error && <p role="alert" className="mt-2 text-xs text-down">{error}</p>}
        </div>
      </div>
    );
  }

  const real = view.accountMode === 'LIVE';
  const maxLot = view.limits?.maxLot ?? 5;
  const st = view.status ?? {};
  const offered = view.markets ?? [{ symbol: 'XAU/USD', code: 'XAUUSD' }];
  const tradesGold = draft.symbols.includes('XAU/USD');
  const tradesBtc = draft.symbols.includes('BTC/USD') && offered.some((m) => m.symbol === 'BTC/USD');
  const on = view.setting?.mode === 'AUTO';

  return (
    <div className="gv-card space-y-4 p-5">
      {toast && (
        <div
          role={toast.kind === 'err' ? 'alert' : 'status'}
          className={`fixed bottom-5 right-5 z-50 max-w-sm rounded-xl border px-4 py-2.5 text-xs font-medium shadow-lg backdrop-blur ${
            toast.kind === 'err'
              ? 'border-down/60 bg-down/95 text-white'
              : 'border-up/60 bg-up/95 text-white'
          }`}
        >
          {toast.text}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-display text-sm font-semibold">
          <PlugZap className="h-4 w-4 text-brand" /> Auto trade · Exness
          <span className={`gv-chip ${on ? 'gv-chip-up' : 'gv-chip-mute'}`}>{on ? 'On' : 'Off'}</span>
          {view.account?.isCent && (
            <span className="rounded-full border border-brand/40 bg-brand/15 px-2 py-0.5 text-[10px] font-semibold text-brand">CENT ({view.account.currency || 'USC'})</span>
          )}
        </h2>
        <button type="button" onClick={openJournal} className="inline-flex items-center gap-1 text-xs text-brand hover:underline"><BookOpen className="h-3.5 w-3.5" /> Trade history</button>
      </div>
      <p className="text-xs leading-relaxed text-mute">Confirmed signals on the markets you pick are traded on your linked Exness account by the server, with the stop and target set at Exness from the first moment. Closed trades are in the Journal.</p>
      {error && <p role="alert" className="text-xs text-down">{error}</p>}

      <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
        {[['Account', view.account?.accountNumber ?? ''], ['Balance', st.balance != null ? (view.account?.isCent ? `${st.balance.toFixed(0)} USC (${(st.balance / 100).toFixed(2)})` : st.balance.toFixed(2)) : '—'], ['Open trades', String(st.positions ?? 0)], ['Floating P/L', st.profit != null ? (view.account?.isCent ? `${st.profit.toFixed(0)} USC` : st.profit.toFixed(2)) : '—']].map(([k, v]) => (
          <div key={k} className="rounded-lg bg-raised px-3 py-2"><p className="text-mute">{k}</p><p className="gv-num mt-0.5 truncate font-mono text-sm text-ink">{v}</p></div>
        ))}
      </div>

      {(view.live?.length ?? 0) > 0 && (
        <div className="rounded-xl border border-line">
          <div className="flex items-center justify-between border-b border-line px-3 py-2 text-xs">
            <span className="flex items-center gap-2 text-ink"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-up" />Open auto trades · live</span>
            {st.profit != null && <span className={`gv-num font-mono text-sm font-semibold ${st.profit >= 0 ? 'text-up' : 'text-down'}`}>{st.profit >= 0 ? '+' : ''}{st.profit.toFixed(2)}</span>}
          </div>
          <ul className="divide-y divide-line text-xs">
            {view.live!.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate"><span className={p.side === 'BUY' ? 'text-up' : 'text-down'}>{p.side}</span> <span className="text-ink">{p.code}</span> {p.lots.toFixed(2)} lot{p.test ? ' · test' : ''}</p>
                  <p className="gv-num truncate font-mono text-[11px] text-mute">{p.entry != null ? p.entry.toFixed(2) : '—'} → {p.price != null ? p.price.toFixed(2) : '—'}{p.stopLoss != null ? ` · SL ${p.stopLoss.toFixed(2)}` : ''}{p.takeProfit != null ? ` · TP ${p.takeProfit.toFixed(2)}` : ''}</p>
                </div>
                <span className={`gv-num shrink-0 font-mono text-sm font-semibold ${p.profit == null ? 'text-mute' : p.profit >= 0 ? 'text-up' : 'text-down'}`}>{p.profit == null ? '—' : `${p.profit >= 0 ? '+' : ''}${p.profit.toFixed(2)}`}</span>
              </li>
            ))}
          </ul>
          <p className="border-t border-line px-3 py-2 text-[11px] text-mute">Updated every 5 seconds from the live Exness price. Your Exness app shows the exact figure, which can differ by the spread, swap or commission.</p>
        </div>
      )}

      {real && !view.riskAccepted && view.access === 'LIVE' && (
        <div className="space-y-2 rounded-xl border border-down/50 bg-down/[0.06] p-4 text-xs leading-relaxed">
          <p className="font-semibold text-down">Treat this as a real-money account</p>
          <p className="text-ink">Exness does not tell the server whether a linked account is demo or real, so it is treated as real. Auto trade will open and close trades without asking each time. Signals can lose, several times in a row, and a fast market can fill a stop at a worse price. Demo results do not predict real results. Only trade money you can afford to lose.</p>
          <p className="text-mute">Limits set by the admin for you: at most {maxLot} lot per trade, and {(view.limits?.dailyLossPct ?? 3) > 0 ? `no new trades once the account is down ${view.limits?.dailyLossPct ?? 3}% in a day` : 'no daily loss limit'}.</p>
          <button type="button" disabled={busy} onClick={() => void post({ action: 'acceptRisk', accept: true })} className="gv-btn gv-btn-danger h-9 px-3 text-xs">I understand, allow auto trade on this account</button>
        </div>
      )}
      {view.blocked && !(real && !view.riskAccepted && view.access === 'LIVE') && <p role="status" className="rounded-lg border border-down/40 bg-down/[0.06] px-3 py-2 text-xs text-down">{view.blocked}</p>}
      {view.haltedToday && <p role="status" className="rounded-lg border border-line bg-raised px-3 py-2 text-xs text-warn">Daily loss limit reached{view.dayLossPct != null ? ` (down ${view.dayLossPct}% today)` : ''}. No new trades until tomorrow (Cambodia time). Open trades keep their stop and target.</p>}
      <p className="text-[11px] text-mute">Your limits (set by the admin): max {maxLot} lot per trade · {(view.limits?.dailyLossPct ?? 3) > 0 ? `new trades pause at ${view.limits?.dailyLossPct ?? 3}% loss in a day` : 'no daily loss limit'}.</p>

      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void post({ action: 'save', ...draft }); }}>
        <label className="block"><span className="gv-label">Mode</span>
          <select className="gv-input mt-1" value={draft.mode} onChange={(e) => setDraft({ ...draft, mode: e.target.value as 'OFF' | 'AUTO' })}>
            <option value="OFF">Off (signals only)</option><option value="AUTO">Auto trade</option>
          </select></label>
        <fieldset><legend className="gv-label">Markets to trade</legend>
          <div className="mt-1 flex gap-1 rounded-lg border border-line bg-raised p-0.5">
            {offered.map(({ symbol: id, code: label }) => {
              const picked = draft.symbols.includes(id);
              return <button key={id} type="button" aria-pressed={picked} onClick={() => setDraft({ ...draft, symbols: picked ? draft.symbols.filter((x) => x !== id) : [...draft.symbols, id] })}
                className={`h-9 flex-1 rounded-md text-xs font-medium ${picked ? 'bg-brand text-black' : 'text-mute'}`}>{label}</button>;
            })}
          </div></fieldset>
        <label className="block"><span className="gv-label">Lot size</span>
          <select className="gv-input mt-1" value={draft.sizingMode} onChange={(e) => setDraft({ ...draft, sizingMode: e.target.value as 'FIXED' | 'RISK' })}>
            <option value="FIXED">Fixed lot</option><option value="RISK">Risk % of balance</option>
          </select></label>
        {draft.sizingMode === 'FIXED' ? (
          <>
            {tradesGold && (
              <label className="block"><span className="gv-label">Gold lot per trade</span>
                <input className="gv-input mt-1" type="number" step="0.01" min="0.01" max={maxLot} value={draft.fixedLot} onChange={(e) => setDraft({ ...draft, fixedLot: Number(e.target.value) })} /></label>
            )}
            {tradesBtc && (
              <label className="block"><span className="gv-label">Bitcoin lot per trade (1 lot = 1 BTC)</span>
                <input className="gv-input mt-1" type="number" step="0.01" min="0.01" max={maxLot} value={draft.btcFixedLot} onChange={(e) => setDraft({ ...draft, btcFixedLot: Number(e.target.value) })} /></label>
            )}
          </>
        ) : (
          <label className="block"><span className="gv-label">Risk per trade (%)</span>
            <input className="gv-input mt-1" type="number" step="0.1" min="0.1" max="3" value={draft.riskPct} onChange={(e) => setDraft({ ...draft, riskPct: Number(e.target.value) })} /></label>
        )}
        <label className="block sm:col-span-2"><span className="gv-label">Target and stop</span>
          <select className="gv-input mt-1" value={draft.targetMode} onChange={(e) => setDraft({ ...draft, targetMode: e.target.value as 'SIGNAL' | 'FIXED' })}>
            <option value="SIGNAL">From the signal (half at TP1, rest to TP2 when the lot can be split)</option><option value="FIXED">Fixed distance, gold only (close all at target)</option>
          </select></label>
        {draft.targetMode === 'FIXED' && (
          <>
            <label className="block"><span className="gv-label">Target (price move, e.g. 7 = 3550 to 3557)</span>
              <input className="gv-input mt-1" type="number" step="0.5" min="1" max="100" value={draft.fixedTp} onChange={(e) => setDraft({ ...draft, fixedTp: Number(e.target.value) })} /></label>
            <label className="block"><span className="gv-label">Stop (price move)</span>
              <input className="gv-input mt-1" type="number" step="0.5" min="1" max="100" value={draft.fixedSl} onChange={(e) => setDraft({ ...draft, fixedSl: Number(e.target.value) })} /></label>
            <p className="text-xs text-mute sm:col-span-2">At {draft.sizingMode === 'FIXED' ? draft.fixedLot.toFixed(2) : 'your'} lot: a win is about ${(draft.fixedTp * 100 * (draft.sizingMode === 'FIXED' ? draft.fixedLot : 0.01)).toFixed(2)} and a loss about ${(draft.fixedSl * 100 * (draft.sizingMode === 'FIXED' ? draft.fixedLot : 0.01)).toFixed(2)}{draft.sizingMode === 'FIXED' ? '' : ' per 0.01 lot'}, before spread.</p>
          </>
        )}
        {tradesGold && (
          <label className="block"><span className="gv-label">Gold max spread (price, e.g. 0.60)</span>
            <input className="gv-input mt-1" type="number" step="0.05" min="0.05" max="5" value={draft.maxSpread} onChange={(e) => setDraft({ ...draft, maxSpread: Number(e.target.value) })} /></label>
        )}
        {tradesBtc && (
          <label className="block"><span className="gv-label">Bitcoin max spread (price, e.g. 40)</span>
            <input className="gv-input mt-1" type="number" step="1" min="1" max="500" value={draft.btcMaxSpread} onChange={(e) => setDraft({ ...draft, btcMaxSpread: Number(e.target.value) })} /></label>
        )}
        <div className="flex items-end gap-2 sm:col-span-2">
          <button type="submit" disabled={busy} className="gv-btn gv-btn-primary h-10 flex-1 text-[13px]">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Save</button>
          <button type="button" disabled={busy} onClick={() => { if (!confirmStop) { setConfirmStop(true); return; } setConfirmStop(false); void post({ action: 'stop' }); }}
            className="gv-btn gv-btn-danger h-10 px-3 text-[13px]" title="Turn auto trade off and close every open auto trade at market">
            <OctagonX className="h-4 w-4" /> {confirmStop ? 'Tap again to close all' : 'Stop all'}
          </button>
        </div>
      </form>
      {view.setting?.closing && <p className="text-xs text-warn">Closing open auto trades on Exness…</p>}
      {view.waiting && <p role="status" className="text-xs text-warn">{view.waiting}</p>}
      {tradesBtc && tradesGold && <p className="text-xs text-mute">Gold and bitcoin can each have one trade open at the same time. Bitcoin targets are a percentage of price, so its stop is larger in dollars than gold&apos;s.</p>}

      {view.canTest && (
        <div className="space-y-2 rounded-xl border border-line p-4">
          <p className="text-xs text-ink">Test trade</p>
          <p className="text-[11px] leading-relaxed text-mute">Sends one market order of the smallest lot, with that market&apos;s stop and target, through the same path a signal takes. It is a real order on the linked account. Close it with Stop all, or let it reach its stop or target.</p>
          <div className="flex flex-wrap gap-2">
            {offered.map((mk) => <button key={mk.symbol} type="button" disabled={busy} onClick={() => void post({ action: 'testTrade', symbol: mk.symbol, side: 'BUY' })} className="gv-btn gv-btn-ghost h-9 px-3 text-xs">Test BUY {mk.code}</button>)}
          </div>
        </div>
      )}
      <p className="text-[11px] leading-relaxed text-mute">Demo results do not guarantee real results, and no setting here can rule out losses. This is a tool, not financial advice.</p>
    </div>
  );
}
