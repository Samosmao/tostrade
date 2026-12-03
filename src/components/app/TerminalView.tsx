'use client';

import React, { useEffect, useState } from 'react';
import { BrainCircuit, Loader2, Sparkles } from 'lucide-react';
import { useMarketCandles } from '@/lib/hooks/useMarketData';
import { useAppStore } from '@/lib/store/useAppStore';
import { useQueryClient } from '@tanstack/react-query';
import { DESK_SYMBOLS, toDeskSymbol } from '@/lib/market/symbols';
import { rowToTechnicalSignal, type SignalRow } from '@/lib/signals/feedTypes';
import { CleanChart } from './CleanChart';
import { useAuth } from '@/components/auth/LoginGate';
import { SignalCard } from './SignalCard';
import { useSignalFeed } from './SignalFeedWatcher';
import { LivePrice } from './LivePrice';
import { BrokerMatch } from './BrokerMatch';
import { SymbolSwitch } from './SymbolSwitch';
import { LEVEL_KEYS, offsetFor, shiftLevels, useBrokerOffset } from '@/lib/store/useBrokerOffset';

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[11px] text-mute">{label}</p>
      <p className="gv-num mt-0.5 font-mono text-[13px] text-ink">{value}</p>
    </div>
  );
}

export function TerminalView() {
  const { activeSymbol, activeTimeframe, setActiveTimeframe, latestSignal, setLatestSignal, setActiveSection } = useAppStore();
  const symbol = toDeskSymbol(activeSymbol);
  const market = DESK_SYMBOLS[symbol];
  // Same query key as the chart and price, so one fetch and one stream serve all three.
  const { data } = useMarketCandles({ timeframe: activeTimeframe });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const queryClient = useQueryClient();
  const { role } = useAuth();
  const isAdmin = role === 'SUPER_ADMIN' || role === 'ADMIN';
  const { data: feed } = useSignalFeed();
  // While the other market's data is still arriving, show nothing rather than the previous market's numbers.
  const current = data?.symbol === symbol ? data : undefined;
  const q = current?.quote;
  const open = current?.liveState === 'MARKET_OPEN';
  const fmt = (v?: number | null) => (v == null ? '—' : v.toFixed(2));
  // Trend strength the scanner last measured, next to the level it waits for.
  const trend = feed?.scanner.symbols.find((s) => s.symbol === symbol);
  const trendOk = trend?.adx != null && (trend.adxNeeded == null || trend.adx >= trend.adxNeeded);
  const scoreOk = trend?.score != null && trend.scoreNeeded != null && Math.abs(trend.score) >= trend.scoreNeeded;
  // A message about one market must not linger under the other.
  useEffect(() => { setError(''); setNote(''); }, [symbol]);

  async function generate() {
    setBusy(true);
    setError('');
    setNote('');
    try {
      // Server runs every strategy on this market and timeframe, asks the AI panel, and records the signal.
      const res = await fetch('/api/signals/records', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ timeframe: activeTimeframe, symbol }) });
      const body = (await res.json().catch(() => null)) as { outcome?: { result: string; message: string }; signal?: SignalRow | null; error?: string } | null;
      // The answer belongs to the market it was asked for; drop it if the user switched meanwhile.
      if (useAppStore.getState().activeSymbol !== symbol) return;
      if (!res.ok || !body?.outcome) { setError(body?.error ?? 'Could not generate a signal. Try again in a moment.'); return; }
      if (body.signal) await setLatestSignal(shiftLevels(rowToTechnicalSignal(body.signal), offsetFor(useBrokerOffset.getState().all, symbol, body.signal.feed), LEVEL_KEYS), false);
      setNote(body.outcome.message);
      void queryClient.invalidateQueries({ queryKey: ['signal-feed'] });
    } catch {
      setError('Could not reach the server. Check your connection.');
    } finally {
      setBusy(false);
    }
  }

  const shownSignal = latestSignal && toDeskSymbol(latestSignal.symbol) === symbol ? latestSignal : null;
  // A signal leaves the Terminal (card and chart lines) once its stop or TP2 is hit; after TP1 it stays
  // until the next signal. Its result stays in the Signals tab.
  const outcome = feed?.signals.find((s) => s.id === shownSignal?.id);
  const done = Boolean(outcome && (outcome.status === 'SL' || outcome.status === 'TP2'));
  const liveSignal = done ? null : shownSignal;

  // Desktop: the whole terminal is exactly the space under the top bar (56px bar + 40px page padding), so nothing drops below the screen.
  return (
    <section aria-label="Trading terminal" className="grid gap-4 xl:h-[calc(100dvh_-_96px)] xl:min-h-[480px] xl:grid-cols-[minmax(0,1fr)_320px] xl:grid-rows-[minmax(0,1fr)]">
      {/* Stacked layouts: the chart card fills one screen (minus top bar, page padding and, on phones, the bottom tabs). */}
      <div className="gv-card flex h-[clamp(440px,calc(100dvh_-_152px_-_env(safe-area-inset-top)_-_env(safe-area-inset-bottom)),900px)] min-w-0 flex-col overflow-hidden md:h-[clamp(440px,calc(100dvh_-_96px),900px)] xl:h-full">
        <div className="flex shrink-0 flex-wrap items-end justify-between gap-x-8 gap-y-3 px-4 pb-3 pt-4">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <SymbolSwitch />
              <p className="text-xs text-mute">{market.name}</p>
            </div>
            <div className="mt-2"><LivePrice size="lg" /></div>
            <BrokerMatch price={q?.price} provider={current?.provider} providerName={current?.providerName} />
          </div>
          <div className="flex gap-6">
            <Stat label="Bid" value={fmt(q?.bid)} />
            <Stat label="Ask" value={fmt(q?.ask)} />
            <Stat label="High" value={fmt(q?.high)} />
            <Stat label="Low" value={fmt(q?.low)} />
          </div>
        </div>
        <CleanChart timeframe={activeTimeframe} onTimeframeChange={setActiveTimeframe} signal={liveSignal} fill />
      </div>

      <aside className="gv-card flex flex-col p-4 xl:max-h-full xl:self-start xl:overflow-y-auto">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-sm font-semibold">Signal · {market.code}</h2>
          <span className="text-xs text-mute">{current?.marketStatus.sessionName ?? ''}</span>
        </div>
        <SignalCard signal={liveSignal} outcome={done ? undefined : outcome} finished={done ? outcome?.status : undefined} />
        {open && trend?.score != null && trend.scoreNeeded != null ? (
          <div className="mt-3 flex items-center justify-between rounded-lg border border-line px-3 py-2">
            <span className="text-xs text-mute">Signal score</span>
            <span className="flex items-center gap-2">
              <span className={`gv-num font-mono text-sm ${scoreOk ? (trend.score > 0 ? 'text-up' : 'text-down') : 'text-warn'}`}>{trend.score > 0 ? '+' : ''}{trend.score} / {trend.scoreNeeded}</span>
              <span className={`gv-chip ${scoreOk ? (trend.score > 0 ? 'gv-chip-up' : 'gv-chip-down') : 'gv-chip-mute'} text-[11px]`}>{scoreOk ? (trend.score > 0 ? 'Buy side' : 'Sell side') : 'Waiting'}</span>
            </span>
          </div>
        ) : open && trend?.adx != null ? (
          <div className="mt-3 flex items-center justify-between rounded-lg border border-line px-3 py-2">
            <span className="text-xs text-mute">Trend strength (ADX)</span>
            <span className="flex items-center gap-2">
              <span className={`gv-num font-mono text-sm ${trendOk ? 'text-up' : 'text-warn'}`}>{trend.adx.toFixed(1)}{trend.adxNeeded != null ? ` / ${trend.adxNeeded}` : ''}</span>
              <span className={`gv-chip ${trendOk ? 'gv-chip-up' : 'gv-chip-mute'} text-[11px]`}>{trendOk ? 'Trending' : 'Waiting for a trend'}</span>
            </span>
          </div>
        ) : null}
        {!open && current && <p className="mt-3 text-xs text-warn">{current.marketStatus.sessionName === 'Daily Maintenance Break' ? 'Daily break. Signals resume within the hour.' : market.alwaysOpen ? 'Reconnecting to the price feed.' : 'Market closed. Signals resume at the open.'}</p>}
        {error && <p role="alert" className="mt-3 text-xs text-down">{error}</p>}
        {note && !error && <p role="status" className="mt-3 text-xs leading-relaxed text-mute">{note}</p>}
        <div className={`mt-4 grid gap-2 ${isAdmin ? 'grid-cols-2' : 'grid-cols-1'}`}>
          {isAdmin && (
            <button type="button" onClick={() => void generate()} disabled={busy || !open} className="gv-btn gv-btn-primary h-10 text-[13px]" title={`Admin only: check ${market.code} on this timeframe now`}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              {busy ? 'Asking AI…' : 'Generate'}
            </button>
          )}
          <button type="button" onClick={() => setActiveSection('ai')} className="gv-btn gv-btn-ghost h-10 text-[13px]">
            <BrainCircuit className="h-4 w-4" /> Ask AI
          </button>
        </div>
        {!isAdmin && <p className="mt-3 text-[11px] leading-relaxed text-mute">Signals arrive automatically. The scanner checks every minute and alerts you when one is confirmed.</p>}
        <p className="mt-4 border-t border-line pt-3 text-[11px] leading-relaxed text-mute">Analysis only, not financial advice.</p>
      </aside>
    </section>
  );
}
