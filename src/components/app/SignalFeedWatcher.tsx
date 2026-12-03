'use client';

import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { TrendingDown, TrendingUp, X } from 'lucide-react';
import { symbolCode, toDeskSymbol } from '@/lib/market/symbols';
import { rowToTechnicalSignal, type SignalFeed, type SignalRow } from '@/lib/signals/feedTypes';
import { useAppStore } from '@/lib/store/useAppStore';
import { LEVEL_KEYS, offsetFor, shiftLevels, useBrokerOffset } from '@/lib/store/useBrokerOffset';

const SEEN_KEY = 'goldvision_last_signal_v1';

/** One shared poll of the server signal desk. Every view reads the same cache entry. */
export function useSignalFeed() {
  return useQuery<SignalFeed>({
    queryKey: ['signal-feed'],
    queryFn: async () => {
      const res = await fetch('/api/signals/records', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as SignalFeed;
    },
    refetchInterval: 15_000,
    staleTime: 10_000,
  });
}

function beep(up: boolean) {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = up ? 880 : 440;
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.8);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.8);
    osc.onended = () => void ctx.close();
  } catch { /* audio blocked until the user interacts with the page */ }
}

/** Mounted once in the app shell: keeps the chart's signal in step with the server and announces new ones. */
export function SignalFeedWatcher() {
  const { data } = useSignalFeed();
  const offsets = useBrokerOffset((s) => s.all);
  const activeSymbol = useAppStore((s) => s.activeSymbol);
  const [toast, setToast] = useState<SignalRow | null>(null);

  useEffect(() => {
    if (!data) return;
    const store = useAppStore.getState();
    const symbol = toDeskSymbol(activeSymbol);
    // The super admin switched this market off while it was on screen: move to one that is on.
    const on = data.markets?.filter((m) => m.enabled).map((m) => m.symbol);
    if (on?.length && !on.includes(symbol)) { store.setActiveSymbol(on[0]!); return; }
    // The newest running signal of the market on screen is what the Terminal shows, so a page refresh never
    // loses it and a gold signal is never drawn on the bitcoin chart.
    const mine = data.signals.filter((s) => s.symbol === symbol);
    const shown = store.latestSignal && toDeskSymbol(store.latestSignal.symbol) === symbol ? store.latestSignal : null;
    // Only desk signals belong on the Terminal. Anything else (a draft an older version of the AI page left there) is replaced or cleared.
    const fromDesk = Boolean(shown && mine.some((s) => s.id === shown.id));
    const running = mine.find((s) => s.running) ?? (fromDesk ? undefined : mine[0]);
    if (running && shown?.id !== running.id) void store.setLatestSignal(shiftLevels(rowToTechnicalSignal(running), offsetFor(offsets, symbol, running.feed), LEVEL_KEYS), false);
    else if (shown && !fromDesk && !running) void store.setLatestSignal(null, false);

    // Alerts cover every market, whichever chart is open.
    const newest = data.signals[0];
    if (!newest) return;
    let seen: string | null = null;
    try { seen = localStorage.getItem(SEEN_KEY); } catch { /* storage unavailable */ }
    if (seen === newest.id) return;
    try { localStorage.setItem(SEEN_KEY, newest.id); } catch { /* ignore */ }
    // Only announce fresh signals: on a first visit the newest one may be hours old.
    if (Date.now() - newest.createdAt > 3 * 60_000) return;
    setToast(newest);
    beep(newest.direction === 'BUY');
    try {
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        const off = offsetFor(offsets, newest.symbol, newest.feed);
        new Notification(`${newest.direction} ${symbolCode(newest.symbol)} ${newest.timeframe}`, { body: `Entry ${(newest.entry + off).toFixed(2)} · SL ${(newest.stopLoss + off).toFixed(2)} · TP ${(newest.tp1 + off).toFixed(2)}` });
      }
    } catch { /* notifications unsupported */ }
  }, [data, offsets, activeSymbol]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 30_000);
    return () => clearTimeout(t);
  }, [toast]);

  if (!toast) return null;
  const buy = toast.direction === 'BUY';
  const off = offsetFor(offsets, toast.symbol, toast.feed);
  const px = (v: number) => (v + off).toFixed(2);
  return (
    <div role="alert" className={`fixed bottom-20 right-3 z-50 w-[min(92vw,340px)] rounded-xl border bg-panel p-4 shadow-2xl shadow-black/60 md:bottom-5 ${buy ? 'border-up/50' : 'border-down/50'}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          {buy ? <TrendingUp className="h-5 w-5 text-up" /> : <TrendingDown className="h-5 w-5 text-down" />}
          <p className="font-display text-sm font-semibold">New {toast.direction} signal · {symbolCode(toast.symbol)} {toast.timeframe}</p>
        </div>
        <button type="button" onClick={() => setToast(null)} aria-label="Dismiss" className="text-mute hover:text-ink"><X className="h-4 w-4" /></button>
      </div>
      <p className="gv-num mt-2 font-mono text-[13px] text-ink">Entry {px(toast.entry)} · SL {px(toast.stopLoss)} · TP {px(toast.tp1)}</p>
      <p className="mt-1 text-xs text-mute">{toast.voters ? `AI ${toast.agreeing}/${toast.voters} · ` : ''}{toast.strategiesFor} strategies agree</p>
      <button type="button" onClick={() => { const s = useAppStore.getState(); s.setActiveSymbol(toast.symbol); s.setActiveSection('overview'); setToast(null); }} className="gv-btn gv-btn-ghost mt-3 h-8 w-full text-xs">Show on chart</button>
    </div>
  );
}
