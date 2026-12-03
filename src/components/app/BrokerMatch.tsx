'use client';

import React, { useEffect, useState } from 'react';
import { BadgeCheck, SlidersHorizontal } from 'lucide-react';
import { DESK_SYMBOLS } from '@/lib/market/symbols';
import { useBrokerOffset } from '@/lib/store/useBrokerOffset';

/**
 * Lets the user line the Binance feed up with their own broker by typing the price their MT5 shows right now.
 * Saved per market. When prices already come from the broker (Exness feed) there is nothing to match.
 */
export function BrokerMatch({ price, provider, providerName }: { price?: number; provider?: string; providerName?: string }) {
  const { symbol, offset, broker, set } = useBrokerOffset();
  const market = DESK_SYMBOLS[symbol];
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(broker);
  const [value, setValue] = useState('');
  const [direct, setDirect] = useState('');
  // A half-typed gold price must not be applied to bitcoin.
  useEffect(() => { setOpen(false); setValue(''); setDirect(''); }, [symbol]);

  if (provider && provider !== 'binance') {
    return (
      <p className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-mute" title={providerName}>
        <BadgeCheck className="h-3 w-3 text-up" /> Broker price{provider === 'exness' ? ' from Exness' : ''}: matches MT5, no offset
      </p>
    );
  }

  // `price` already includes the offset; the raw feed price is what a typed broker price is compared with.
  const raw = price === undefined ? undefined : price - offset;
  const typed = Number(value);
  const d = Number(direct);
  const next = direct !== '' && direct !== '-' && Number.isFinite(d) ? d : raw !== undefined && value !== '' && Number.isFinite(typed) ? typed - raw : null;
  const valid = next !== null && Math.abs(next) <= market.maxOffset;

  return (
    <div className="mt-1.5 text-[11px] text-mute">
      <button type="button" onClick={() => { setOpen((v) => !v); setName(broker); setValue(''); setDirect(''); }} aria-expanded={open}
        className="inline-flex items-center gap-1.5 hover:text-ink">
        <SlidersHorizontal className="h-3 w-3" />
        {offset ? <>Binance feed, adjusted{broker ? ` to ${broker}` : ''} <span className="gv-num text-brand">{offset > 0 ? '+' : ''}{offset.toFixed(2)}</span></> : 'Price differs from your broker? Match it'}
      </button>
      {open && (
        <form className="mt-2 w-full max-w-xs space-y-2 rounded-xl border border-line bg-raised p-3"
          onSubmit={(e) => { e.preventDefault(); if (valid) { set(next!, name.trim()); setOpen(false); } }}>
          <p className="leading-relaxed">Open {market.code} in your MT5 and type the price it shows right now. The chart, price and signal levels shift to match. This is saved for {market.code} only.</p>
          <input aria-label="Broker name" className="gv-input h-9" placeholder="Broker (e.g. Ultima)" maxLength={24} value={name} onChange={(e) => setName(e.target.value)} />
          <input aria-label="Broker price now" className="gv-input gv-num h-9 font-mono" inputMode="decimal" placeholder={price?.toFixed(2) ?? 'Price'} value={value} onChange={(e) => setValue(e.target.value.replace(',', '.'))} />
          <input aria-label="Offset" className="gv-input gv-num h-9 font-mono" inputMode="text" placeholder={`Or type the offset, e.g. ${market.defaultOffset || -20}`} value={direct} onChange={(e) => setDirect(e.target.value.replace(',', '.').replace(/[^0-9.\-]/g, ''))} />
          {next !== null && <p className={valid ? 'text-ink' : 'text-down'}>{valid ? `Offset ${next > 0 ? '+' : ''}${next.toFixed(2)}` : `That is more than ${market.maxOffset} away. Check the number.`}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={!valid} className="gv-btn gv-btn-primary h-8 flex-1 text-xs">Apply</button>
            {market.defaultOffset !== 0 && <button type="button" onClick={() => { set(market.defaultOffset, ''); setOpen(false); }} className="gv-btn gv-btn-ghost h-8 text-xs">Default ({market.defaultOffset})</button>}
            <button type="button" onClick={() => { set(0, ''); setOpen(false); }} className="gv-btn gv-btn-ghost h-8 text-xs">Raw</button>
          </div>
          <p className="leading-relaxed">The gap between feeds drifts over the day, so re-match when it looks off. Auto trade does not depend on it: the EA uses your broker&apos;s own price.</p>
        </form>
      )}
    </div>
  );
}
