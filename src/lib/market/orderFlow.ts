import type { DeskSymbol } from '@/lib/market/symbols';

/**
 * Order flow from a venue with a real order book: the perpetual contract on Binance Futures (public data, no key).
 * Taker buys minus taker sells over the last three closed M15 candles, as a share of their volume (-1 to 1).
 * It is one venue's flow, not the whole gold market; it is used only to confirm a trend that is just starting.
 */
const CONTRACT: Record<DeskSymbol, string> = { 'XAU/USD': 'XAUUSDT', 'BTC/USD': 'BTCUSDT' };

/** Pure: delta share of the given candles. `rows` are Binance kline rows (volume at 5, taker buy volume at 9). */
export function takerDelta(rows: ReadonlyArray<ReadonlyArray<unknown>>): number | null {
  let volume = 0, buys = 0;
  for (const r of rows) { volume += Number(r[5]); buys += Number(r[9]); }
  return Number.isFinite(volume) && Number.isFinite(buys) && volume > 0 ? (2 * buys - volume) / volume : null;
}

export async function recentTakerDelta(symbol: DeskSymbol): Promise<number | null> {
  try {
    const res = await fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=${CONTRACT[symbol]}&interval=15m&limit=5`, { signal: AbortSignal.timeout(5000), cache: 'no-store' });
    if (!res.ok) return null;
    const rows = (await res.json()) as unknown[][];
    const now = Date.now();
    const closed = rows.filter((r) => Number(r[6]) < now).slice(-3);
    // Stale data (venue down) must not confirm anything.
    if (closed.length < 3 || now - Number(closed.at(-1)![6]) > 20 * 60_000) return null;
    return takerDelta(closed);
  } catch {
    return null;
  }
}
