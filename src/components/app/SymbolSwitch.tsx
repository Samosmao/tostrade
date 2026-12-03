'use client';

import React from 'react';
import { DESK_SYMBOLS, toDeskSymbol, type DeskSymbol } from '@/lib/market/symbols';
import { useAppStore } from '@/lib/store/useAppStore';
import { useSignalFeed } from './SignalFeedWatcher';

/** Markets the super admin has switched on, or null until the server has said. */
export function useEnabledSymbols(): DeskSymbol[] | null {
  const { data } = useSignalFeed();
  return data?.markets ? data.markets.filter((m) => m.enabled).map((m) => m.symbol) : null;
}

/** Gold / bitcoin switch. The chart, live price, signal card and Generate all follow the chosen market. */
export function SymbolSwitch() {
  const active = toDeskSymbol(useAppStore((s) => s.activeSymbol));
  const setActive = useAppStore((s) => s.setActiveSymbol);
  const enabled = useEnabledSymbols();
  // Until the list arrives, and when only one market is on, there is nothing to switch: show a plain label,
  // so a market that is switched off never flashes up as a button.
  if (!enabled || enabled.length < 2) {
    return <span className="rounded-md bg-brand/15 px-3 py-1 text-xs font-semibold tracking-wider text-brand">{DESK_SYMBOLS[active].code}</span>;
  }
  return (
    <div role="group" aria-label="Market" className="inline-flex rounded-lg border border-line bg-raised p-0.5">
      {enabled.map((id) => (
        <button key={id} type="button" onClick={() => setActive(id)} aria-pressed={active === id} title={DESK_SYMBOLS[id].name}
          className={`rounded-md px-3 py-1 text-xs font-semibold tracking-wider transition ${active === id ? 'bg-brand text-black' : 'text-mute hover:text-ink'}`}>
          {DESK_SYMBOLS[id].code}
        </button>
      ))}
    </div>
  );
}
