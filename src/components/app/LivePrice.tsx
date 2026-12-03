'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useMarketCandles } from '@/lib/hooks/useMarketData';
import { useAppStore } from '@/lib/store/useAppStore';

/** Live XAUUSD price that flashes green/red on each tick. Shares the chart's stream. */
export function LivePrice({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' }) {
  const timeframe = useAppStore((s) => s.activeTimeframe);
  const { data } = useMarketCandles({ timeframe });
  const price = data?.quote.price;
  const prev = useRef<number | undefined>(undefined);
  const [flash, setFlash] = useState<'up' | 'down' | null>(null);

  useEffect(() => {
    if (price === undefined) return;
    if (prev.current !== undefined && price !== prev.current) {
      setFlash(price > prev.current ? 'up' : 'down');
      const t = setTimeout(() => setFlash(null), 450);
      prev.current = price;
      return () => clearTimeout(t);
    }
    prev.current = price;
  }, [price]);

  const change = data?.quote.changePercent ?? 0;
  const open = data?.liveState === 'MARKET_OPEN';
  const live = data?.deliveryStatus === 'STREAMING';
  const big = size === 'lg' ? 'text-3xl sm:text-4xl' : size === 'sm' ? 'text-base' : 'text-xl';

  return (
    <div className="flex items-baseline gap-3">
      <span
        className={`gv-num font-display font-semibold transition-colors duration-300 ${big} ${
          flash === 'up' ? 'text-up' : flash === 'down' ? 'text-down' : 'text-ink'
        }`}
        aria-live="off"
      >
        {price !== undefined ? price.toFixed(2) : '—'}
      </span>
      {price !== undefined && (
        <span className={`gv-num text-sm font-medium ${change >= 0 ? 'text-up' : 'text-down'}`}>
          {change >= 0 ? '+' : ''}
          {change.toFixed(2)}%
        </span>
      )}
      <span className="inline-flex items-center gap-1.5 text-xs text-mute" title={data?.providerName}>
        <span className={`h-1.5 w-1.5 rounded-full ${!open ? 'bg-mute' : live ? 'animate-pulse bg-up' : 'bg-warn'}`} />
        {!data ? 'Connecting' : !open ? 'Closed' : live ? 'Live' : 'Syncing'}
      </span>
    </div>
  );
}
