/**
 * One door to prices. A desk symbol is served by the member's broker (Exness, when the super admin has
 * connected a read-only key and the instrument exists on that account) or by the public Binance contract.
 *
 * The two feeds quote slightly different prices (gold differs by several dollars), so anything that
 * compares prices over time must stay on ONE feed: the scanner names its feed explicitly and records it
 * on each signal. Only the chart may fall back from Exness to Binance by itself, and its data says which
 * feed it came from so the browser applies the right offset.
 */
import type { MarketDatasetResponse, Timeframe } from '@/types/market';
import { binanceProviderName, cachedBinanceDataset, getBinanceDataset, subscribeBinanceStream } from './binanceLive';
import { cachedExnessDataset, exnessProviderName, exnessServes, getExnessDataset, loadExnessConfig, subscribeExnessStream } from './exnessFeed';
import type { ProviderTick } from './streamCandles';
import { DEFAULT_SYMBOL, isDeskSymbol, type DeskSymbol } from './symbols';

export type FeedId = 'binance' | 'exness';
export const toFeedId = (value: unknown): FeedId => (value === 'exness' ? 'exness' : 'binance');

/** The feed to use for this symbol right now. */
export async function activeFeed(symbol: DeskSymbol): Promise<FeedId> {
  return (await exnessServes(symbol)) ? 'exness' : 'binance';
}

export async function feedProviderName(symbol: DeskSymbol, feed: FeedId): Promise<string> {
  const instrument = feed === 'exness' ? (await loadExnessConfig())?.instruments[symbol] : undefined;
  return instrument ? exnessProviderName(instrument) : binanceProviderName(symbol);
}

/**
 * Candles and quote. With `source` the answer comes from that feed or the call fails (no silent switch).
 * Without it the active feed is used, and a failing Exness call is answered from Binance instead.
 */
export async function getDeskDataset(options: { timeframe: Timeframe; symbol?: string; limit?: number; source?: FeedId }): Promise<MarketDatasetResponse> {
  const symbol = options.symbol ?? DEFAULT_SYMBOL;
  if (!isDeskSymbol(symbol)) return getBinanceDataset(options); // refuses unknown symbols
  const feed = options.source ?? (await activeFeed(symbol));
  if (feed === 'exness') {
    try {
      return await getExnessDataset({ symbol, timeframe: options.timeframe, limit: options.limit });
    } catch (err) {
      if (options.source) throw err;
    }
  }
  return getBinanceDataset({ symbol, timeframe: options.timeframe, limit: options.limit });
}

export function subscribeFeedStream(feed: FeedId, listener: (tick: ProviderTick | null, status?: string) => void, symbol: DeskSymbol): () => void {
  return feed === 'exness' ? subscribeExnessStream(listener, symbol) : subscribeBinanceStream(listener, symbol);
}

export function cachedFeedDataset(feed: FeedId, timeframe: Timeframe, symbol: DeskSymbol) {
  return feed === 'exness' ? cachedExnessDataset(timeframe, symbol) : cachedBinanceDataset(timeframe, symbol);
}
