'use client';

import { create } from 'zustand';
import { DEFAULT_SYMBOL, DESK_SYMBOL_IDS, DESK_SYMBOLS, toDeskSymbol, type DeskSymbol } from '@/lib/market/symbols';
import type { MarketDatasetResponse } from '@/types/market';

/** One saved offset per market: gold and bitcoin sit at very different distances from a broker's price. */
const KEYS: Record<DeskSymbol, string> = { 'XAU/USD': 'goldvision_broker_offset_v1', 'BTC/USD': 'goldvision_broker_offset_btc_v1' };
/** Gold's site-wide default: the Binance contract reads about 6.00 above the owner's broker (Ultima). Each browser can override it. */
export const DEFAULT_OFFSET = DESK_SYMBOLS[DEFAULT_SYMBOL].defaultOffset;

type Entry = { offset: number; broker: string };
const defaults = (): Record<DeskSymbol, Entry> => Object.fromEntries(DESK_SYMBOL_IDS.map((id) => [id, { offset: DESK_SYMBOLS[id].defaultOffset, broker: '' }])) as Record<DeskSymbol, Entry>;

function load(symbol: DeskSymbol): Entry {
  try {
    const v = JSON.parse(localStorage.getItem(KEYS[symbol]) ?? 'null') as { offset?: unknown; broker?: unknown } | null;
    const offset = Number(v?.offset);
    // Feeds differ by a bounded amount; anything larger is a typo.
    if (v && Number.isFinite(offset) && Math.abs(offset) <= DESK_SYMBOLS[symbol].maxOffset) return { offset, broker: typeof v.broker === 'string' ? v.broker.slice(0, 24) : '' };
  } catch { /* storage unavailable */ }
  return { offset: DESK_SYMBOLS[symbol].defaultOffset, broker: '' };
}

interface OffsetState {
  /** The market `offset` and `broker` currently describe (the one on the chart). */
  symbol: DeskSymbol;
  offset: number;
  broker: string;
  /** Every market's offset, for views that show several markets at once. */
  all: Record<DeskSymbol, Entry>;
  hydrated: boolean;
  hydrate: () => void;
  use: (symbol: string) => void;
  set: (offset: number, broker: string) => void;
}

/** Per-browser price offset so the feed lines up with the user's own broker (Exness, Ultima, ...). */
export const useBrokerOffset = create<OffsetState>((set, get) => ({
  symbol: DEFAULT_SYMBOL,
  offset: DEFAULT_OFFSET,
  broker: '',
  all: defaults(),
  hydrated: false,
  hydrate: () => {
    const all = Object.fromEntries(DESK_SYMBOL_IDS.map((id) => [id, load(id)])) as Record<DeskSymbol, Entry>;
    set({ all, ...all[get().symbol], hydrated: true });
  },
  use: (value) => {
    const symbol = toDeskSymbol(value);
    set({ symbol, ...get().all[symbol] });
  },
  set: (offset, broker) => {
    const symbol = get().symbol;
    const clean = Math.round(offset * 100) / 100;
    try { localStorage.setItem(KEYS[symbol], JSON.stringify({ offset: clean, broker })); } catch { /* ignore */ }
    set({ offset: clean, broker, all: { ...get().all, [symbol]: { offset: clean, broker } } });
  },
}));

/**
 * Offset of one market, whatever the chart currently shows. The offset exists to line the Binance contract up
 * with the broker; prices that already come from the broker (`provider` other than binance) are never shifted.
 */
export function offsetFor(all: Record<DeskSymbol, Entry>, symbol: unknown, provider?: string | null): number {
  if (provider && provider !== 'binance') return 0;
  return all[toDeskSymbol(symbol)]?.offset ?? 0;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

export function applyOffset<T extends MarketDatasetResponse>(data: T, offset: number): T {
  if (!offset) return data;
  const s = (v: number) => r2(v + offset);
  const q = data.quote;
  return {
    ...data,
    candles: data.candles.map((c) => ({ ...c, open: s(c.open), high: s(c.high), low: s(c.low), close: s(c.close) })),
    quote: { ...q, price: s(q.price), bid: q.bid == null ? q.bid : s(q.bid), ask: q.ask == null ? q.ask : s(q.ask), open: s(q.open), high: s(q.high), low: s(q.low), previousClose: s(q.previousClose) },
  };
}

/** Shift server-computed price levels (signals, AI levels) into the broker's price space. */
export function shiftLevels<T extends object>(obj: T, offset: number, keys: readonly string[]): T {
  if (!offset) return obj;
  const out = { ...obj } as Record<string, unknown>;
  for (const k of keys) if (typeof out[k] === 'number') out[k] = r2((out[k] as number) + offset);
  return out as T;
}
export const LEVEL_KEYS = ['entry', 'stopLoss', 'tp1', 'tp2', 'tp3'] as const;
