import type { DeskSymbol } from '@/lib/market/symbols';

/**
 * AI exit: what the panel last said about this desk's open positions. The scanner writes it, the executor reads it.
 * Kept in this process only: after a restart there is no advice until the next check, so nothing is closed on old words.
 */
type Side = 'BUY' | 'SELL';
interface Advice { until: number; text: string }
const root = globalThis as typeof globalThis & { goldvisionExitAdvice?: Map<string, Advice> };
const store: Map<string, Advice> = (root.goldvisionExitAdvice ??= new Map());
const key = (symbol: DeskSymbol, side: Side) => `${symbol}:${side}`;

/** How far price must have moved in the position's favour before an AI exit closes it: past the spread, a real gain. */
export const MIN_EXIT_GAIN: Partial<Record<DeskSymbol, number>> = { 'XAU/USD': 2 };

export function setExitAdvice(symbol: DeskSymbol, side: Side, text: string | null, ttlMs: number): void {
  if (text) store.set(key(symbol, side), { until: Date.now() + ttlMs, text });
  else store.delete(key(symbol, side));
}

/** True while the panel's last check says the market has turned against positions on this side. */
export function exitAdvised(symbol: DeskSymbol, side: Side): boolean {
  const a = store.get(key(symbol, side));
  return Boolean(a && a.until > Date.now());
}
