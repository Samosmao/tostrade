'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Check, Crosshair, Loader2 } from 'lucide-react';

interface Strategy { id: string; name: string; description: string }
type RegimeMode = 'ALL' | 'NOT_RANGING' | 'TRENDING_ONLY';
interface Market { symbol: string; code: string; ids: string[]; minAgree: number; regimeMode?: RegimeMode; htfCheck?: boolean; smc?: boolean; delta?: boolean; aiExit?: boolean }
type Draft = { ids: string[]; minAgree: number; regimeMode: RegimeMode; htfCheck: boolean; smc: boolean; delta: boolean; aiExit: boolean };
interface View { strategies: Strategy[]; markets: Market[]; error?: string }

/** Super admin: tick the strategies the scanner runs on each market, and how many of them must agree. */
export function StrategiesCard() {
  const [view, setView] = useState<View | null>(null);
  const [draft, setDraft] = useState<Record<string, Draft>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState('');

  const accept = (json: View) => {
    setView(json);
    setDraft(Object.fromEntries(json.markets.map((m) => [m.symbol, { ids: m.ids, minAgree: m.minAgree, regimeMode: m.regimeMode ?? 'NOT_RANGING', htfCheck: m.htfCheck ?? true, smc: m.smc ?? false, delta: m.delta ?? false, aiExit: m.aiExit ?? false }])));
  };
  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/super-admin/strategies', { cache: 'no-store' });
      const json = (await res.json().catch(() => null)) as View | null;
      if (res.ok && json?.markets) accept(json);
      else setError(json?.error ?? `Could not load strategies (HTTP ${res.status}).`);
    } catch { setError('Could not reach the server.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (!saved) return; const t = setTimeout(() => setSaved(null), 2500); return () => clearTimeout(t); }, [saved]);

  function toggle(symbol: string, id: string) {
    setDraft((d) => {
      const cur: Draft = d[symbol] ?? { ids: [], minAgree: 1, regimeMode: 'ALL', htfCheck: true, smc: false, delta: false, aiExit: false };
      const ids = cur.ids.includes(id) ? cur.ids.filter((x) => x !== id) : [...cur.ids, id];
      // Keep the agreement count possible: it can never exceed the number of ticked strategies.
      return { ...d, [symbol]: { ...cur, ids, minAgree: Math.max(1, Math.min(cur.minAgree, ids.length || 1)) } };
    });
  }

  async function save(symbol: string) {
    const cur = draft[symbol];
    if (!cur) return;
    setBusy(symbol);
    setError('');
    try {
      const res = await fetch('/api/super-admin/strategies', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ symbol, ids: cur.ids, minAgree: cur.minAgree, regimeMode: cur.regimeMode, htfCheck: cur.htfCheck, smc: cur.smc, delta: cur.delta, aiExit: cur.aiExit }) });
      const json = (await res.json().catch(() => null)) as View | null;
      if (res.ok && json?.markets) { accept(json); setSaved(symbol); }
      else setError(json?.error ?? 'Could not save.');
    } catch { setError('Could not reach the server. Nothing was changed.'); } finally { setBusy(null); }
  }

  return (
    <div className="gv-card overflow-hidden" data-testid="super-admin-strategies-card">
      <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
        <h3 className="flex items-center gap-2 font-display text-sm font-semibold"><Crosshair className="h-4 w-4 text-brand" /> Strategies per market</h3>
        {!view && !error && <Loader2 className="h-4 w-4 animate-spin text-mute" />}
      </div>
      <p className="px-5 pt-4 text-xs leading-relaxed text-mute">The scanner runs only the ticked strategies on each market. A signal goes to the AI panel when at least the chosen number of them point the same way and more point that way than the other. The higher timeframe, the AI confidence and the news pause still apply.</p>
      <div className="grid gap-5 px-5 py-4 lg:grid-cols-2">
        {(view?.markets ?? []).map((m) => {
          const cur: Draft = draft[m.symbol] ?? { ids: m.ids, minAgree: m.minAgree, regimeMode: m.regimeMode ?? 'NOT_RANGING', htfCheck: m.htfCheck ?? true, smc: m.smc ?? false, delta: m.delta ?? false, aiExit: m.aiExit ?? false };
          const changed = cur.aiExit !== (m.aiExit ?? false) || cur.smc !== (m.smc ?? false) || cur.delta !== (m.delta ?? false) || cur.htfCheck !== (m.htfCheck ?? true) || cur.regimeMode !== (m.regimeMode ?? 'NOT_RANGING') || cur.minAgree !== m.minAgree || cur.ids.length !== m.ids.length || cur.ids.some((id) => !m.ids.includes(id));
          return (
            <fieldset key={m.symbol} className="rounded-xl border border-line p-4">
              <legend className="px-1 font-display text-sm font-semibold">{m.code} <span className="font-sans text-xs font-normal text-mute">· {cur.ids.length} of {view!.strategies.length} on</span></legend>
              <div className="space-y-1.5">
                {view!.strategies.map((s) => {
                  const on = cur.ids.includes(s.id);
                  return (
                    <button key={s.id} type="button" role="checkbox" aria-checked={on} onClick={() => toggle(m.symbol, s.id)} title={s.description}
                      className={`flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left text-sm transition ${on ? 'border-brand/50 bg-brand/[0.07] text-ink' : 'border-line text-mute hover:text-ink'}`}>
                      <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-md border ${on ? 'border-brand bg-brand text-black' : 'border-line'}`}>{on && <Check className="h-3.5 w-3.5" />}</span>
                      <span className="min-w-0 truncate">{s.name}</span>
                    </button>
                  );
                })}
              </div>
              <label className="mt-4 block text-xs text-mute">
                Strategies that must agree
                <select className="gv-input mt-1" value={Math.min(cur.minAgree, Math.max(1, cur.ids.length))} disabled={!cur.ids.length}
                  onChange={(e) => setDraft((d) => ({ ...d, [m.symbol]: { ...cur, minAgree: Number(e.target.value) } }))}>
                  {Array.from({ length: Math.max(1, cur.ids.length) }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n} of {cur.ids.length}</option>)}
                </select>
              </label>
              <label className="mt-4 block text-xs text-mute">
                When to look for signals
                <select className="gv-input mt-1" value={cur.regimeMode} onChange={(e) => setDraft((d) => ({ ...d, [m.symbol]: { ...cur, regimeMode: e.target.value as RegimeMode } }))}>
                  <option value="ALL">Always (trending or sideways)</option>
                  <option value="NOT_RANGING">Skip sideways markets (ADX below 20)</option>
                  <option value="TRENDING_ONLY">Only in a trend (ADX 25 or more)</option>
                </select>
              </label>
              {m.symbol === 'XAU/USD' && <p className="mt-4 rounded-lg border border-line p-3 text-[11px] leading-relaxed text-mute">Gold signals come from the trend score engine: EMA 20/50, RSI, MACD and the 20-candle average on M15, plus the H1 trend. A score of 4 opens a signal when order flow agrees (price beyond yesterday's value area from real traded volume); stop 1.5 x ATR, TP1 1.5R, TP2 3R. The strategy ticks, the agreement count and the market condition above are not used for gold, and the AI models do not vote on it.</p>}
              <label className={`mt-4 block text-xs text-mute ${m.symbol === 'XAU/USD' ? 'hidden' : ''}`}>
                Higher timeframe (H1) must agree
                <select className="gv-input mt-1" value={cur.htfCheck ? 'on' : 'off'} onChange={(e) => setDraft((d) => ({ ...d, [m.symbol]: { ...cur, htfCheck: e.target.value === 'on' } }))}>
                  <option value="on">Yes: fewer signals, more profit per signal in the replay</option>
                  <option value="off">No: M15 only, about twice as many signals</option>
                </select>
              </label>
              {m.symbol === 'XAU/USD' && (
                <div className="mt-4 rounded-lg border border-line p-3">
                  <p className="text-xs font-medium text-ink">Extra strategies</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-mute">Run on their own rules beside the vote above: no AI vote, their own stop and target, and auto trade follows them.</p>
                  <label className="mt-3 block text-xs text-mute">
                    SMC pullback
                    <select className="gv-input mt-1" value={cur.smc ? 'on' : 'off'} onChange={(e) => setDraft((d) => ({ ...d, [m.symbol]: { ...cur, smc: e.target.value === 'on' } }))}>
                      <option value="off">Off</option>
                      <option value="on">On: about 1 to 2 a day, stop behind the zone, target 2R</option>
                    </select>
                  </label>
                  <label className="mt-3 block text-xs text-mute">
                    Order flow divergence
                    <select className="gv-input mt-1" value={cur.delta ? 'on' : 'off'} onChange={(e) => setDraft((d) => ({ ...d, [m.symbol]: { ...cur, delta: e.target.value === 'on' } }))}>
                      <option value="off">Off</option>
                      <option value="on">On: about 1 a day in London and New York, TP 20 / SL 10</option>
                    </select>
                  </label>
                </div>
              )}
              {m.symbol === 'XAU/USD' && (
                <div className="mt-4 rounded-lg border border-line p-3">
                  <p className="text-xs font-medium text-ink">AI exit</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-mute">While a position is open, the AI models are asked every 5 minutes whether the market has turned against it. When 2 models say so, a position that is at least $2 in profit is closed. A position at a loss is never closed by this; its stop and target stay.</p>
                  <label className="mt-3 block text-xs text-mute">
                    Close early in profit
                    <select className="gv-input mt-1" value={cur.aiExit ? 'on' : 'off'} onChange={(e) => setDraft((d) => ({ ...d, [m.symbol]: { ...cur, aiExit: e.target.value === 'on' } }))}>
                      <option value="off">Off: hold to target or stop</option>
                      <option value="on">On: smaller wins, fewer winners given back</option>
                    </select>
                  </label>
                </div>
              )}
              {cur.regimeMode !== 'ALL' && <p className="mt-2 text-[11px] text-mute">Fewer signals: the scanner waits while the market is {cur.regimeMode === 'TRENDING_ONLY' ? 'not clearly trending' : 'sideways'}.</p>}
              {cur.ids.length > 0 && cur.minAgree === 1 && cur.ids.length > 1 && <p className="mt-2 text-[11px] text-warn">With 1, a single strategy is enough to ask the AI. Expect more signals of lower agreement.</p>}
              {!cur.ids.length && <p className="mt-2 text-[11px] text-down">Tick at least one strategy.</p>}
              <div className="mt-3 flex items-center gap-3">
                <button type="button" disabled={busy !== null || !changed || !cur.ids.length} onClick={() => void save(m.symbol)} className="gv-btn gv-btn-primary h-9 px-4 text-[13px]">
                  {busy === m.symbol ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Save {m.code}
                </button>
                {saved === m.symbol && <span role="status" className="text-xs text-up">Saved. The scanner uses it from the next candle.</span>}
                {changed && saved !== m.symbol && <span className="text-xs text-mute">Not saved yet</span>}
              </div>
            </fieldset>
          );
        })}
      </div>
      {error && <p role="alert" className="border-t border-line px-5 py-3 text-xs text-down">{error}</p>}
      <p className="border-t border-line px-5 py-3 text-[11px] leading-relaxed text-mute">A change resets nothing: past signals and the win rate stay as they are, so compare results before and after by date. Fewer strategies were not better in the replay on past candles; treat a new set as an experiment and judge it on the Signals page.</p>
    </div>
  );
}
