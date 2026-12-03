/**
 * Binance USDⓈ-M perpetuals as the real-time feed: XAUUSDT for gold, BTCUSDT for bitcoin.
 * Public market data only: no API key, no account access, no order endpoints.
 * One shared upstream WebSocket pair per symbol and server process; browsers receive ticks over SSE.
 */
import { applyProviderTick, mergeStreamSnapshot, type ProviderTick } from './streamCandles';
import { getMarketStatus } from './calendar';
import { DEFAULT_SYMBOL, DESK_SYMBOLS, isDeskSymbol, type DeskSymbol } from './symbols';
import { TIMEFRAME_METADATA, type Timeframe, type MarketDatasetResponse, type OHLCVCandle, OHLCVCandleSchema } from '@/types/market';
import { FeedError } from './twelveDataLive';

const REST = 'https://fapi.binance.com';
/** Gold's provider label, kept under its old name for existing imports. */
export const BINANCE_PROVIDER_NAME = DESK_SYMBOLS['XAU/USD'].providerName;
export const binanceProviderName = (symbol: DeskSymbol) => DESK_SYMBOLS[symbol].providerName;
const INTERVAL: Record<Timeframe, string> = { M1: '1m', M5: '5m', M15: '15m', M30: '30m', H1: '1h', H4: '4h', D1: '1d', W1: '1w' };

type Listener = (tick: ProviderTick | null, status?: string) => void;
type Book = { bid: number; ask: number; at: number };
/** Everything that belongs to one symbol's stream, so gold and bitcoin never touch each other's prices. */
type Feed = {
  datasets: Map<Timeframe, MarketDatasetResponse>;
  listeners: Set<Listener>;
  sockets: WebSocket[];
  timer: ReturnType<typeof setTimeout> | null;
  attempt: number;
  last: ProviderTick | null;
  lastSentAt: number;
  queued: ProviderTick | null;
  flush: ReturnType<typeof setTimeout> | null;
  book: Book | null;
};
type Shared = {
  cache: Map<string, { value: unknown; expires: number }>;
  pending: Map<string, Promise<unknown>>;
  feeds: Map<DeskSymbol, Feed>;
};
const root = globalThis as typeof globalThis & { goldvisionBinanceV2?: Shared };
const shared = (root.goldvisionBinanceV2 ??= { cache: new Map(), pending: new Map(), feeds: new Map() });

function feedOf(symbol: DeskSymbol): Feed {
  let feed = shared.feeds.get(symbol);
  if (!feed) {
    feed = { datasets: new Map(), listeners: new Set(), sockets: [], timer: null, attempt: 0, last: null, lastSentAt: 0, queued: null, flush: null, book: null };
    shared.feeds.set(symbol, feed);
  }
  return feed;
}

async function getJson(path: string, ttl: number): Promise<unknown> {
  const hit = shared.cache.get(path);
  if (hit && hit.expires > Date.now()) return hit.value;
  const running = shared.pending.get(path);
  if (running) return running;
  const promise = (async () => {
    let response: Response;
    try { response = await fetch(REST + path, { signal: AbortSignal.timeout(8000), cache: 'no-store' }); } catch { throw new FeedError('DISCONNECTED'); }
    if (response.status === 429 || response.status === 418) throw new FeedError('RATE_LIMITED');
    if (!response.ok) throw new FeedError('DISCONNECTED');
    const value = await response.json();
    if (shared.cache.size > 128) shared.cache.clear();
    shared.cache.set(path, { value, expires: Date.now() + ttl });
    return value;
  })();
  shared.pending.set(path, promise);
  try { return await promise; } finally { shared.pending.delete(path); }
}

function toCandles(rows: unknown, timeframe: Timeframe, now: number): OHLCVCandle[] {
  if (!Array.isArray(rows)) throw new FeedError('DISCONNECTED');
  const seconds = TIMEFRAME_METADATA[timeframe].seconds;
  const out: OHLCVCandle[] = [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const time = Math.floor(Number(row[0]) / 1000);
    const parsed = OHLCVCandleSchema.safeParse({ time, open: Number(row[1]), high: Number(row[2]), low: Number(row[3]), close: Number(row[4]), volume: Number(row[5]), isConfirmed: time + seconds <= now });
    if (parsed.success && time <= now) out.push(parsed.data);
  }
  return out.sort((a, b) => a.time - b.time);
}

/**
 * Candles and quote for one desk symbol. For gold the spot calendar decides open/closed (the perpetual
 * trades through the weekend but signals must not); bitcoin is always open.
 */
export async function getBinanceDataset(options: { timeframe: Timeframe; symbol?: string; limit?: number }): Promise<MarketDatasetResponse> {
  const symbol = options.symbol ?? DEFAULT_SYMBOL;
  // Never answer a request for one instrument with another instrument's prices.
  if (!isDeskSymbol(symbol)) throw new FeedError('DISCONNECTED');
  const info = DESK_SYMBOLS[symbol];
  const feed = feedOf(symbol);
  const { timeframe } = options;
  const limit = Math.min(500, Math.max(30, options.limit ?? 250));
  const previous = feed.datasets.get(timeframe);
  const now = Math.floor(Date.now() / 1000);
  try {
    const [rows, ticker] = await Promise.all([
      getJson(`/fapi/v1/klines?symbol=${info.upstream}&interval=${INTERVAL[timeframe]}&limit=500`, timeframe === 'M1' ? 5000 : 15000),
      getJson(`/fapi/v1/ticker/24hr?symbol=${info.upstream}`, 10000),
    ]);
    const candles = toCandles(rows, timeframe, now);
    if (!candles.length) throw new FeedError('STALE_DATA');
    const t = ticker as { lastPrice?: string; openPrice?: string; highPrice?: string; lowPrice?: string };
    const market = getMarketStatus(symbol);
    const liveState = market.isOpen ? 'MARKET_OPEN' : 'MARKET_CLOSED';
    const bar = candles.at(-1)!;
    const last = feed.last && feed.last.timestamp >= bar.time ? feed.last.price : Number(t.lastPrice ?? bar.close);
    const open = Number(t.openPrice ?? candles[0]!.open);
    const change = last - open;
    const book = feed.book && Date.now() - feed.book.at < 10000 ? feed.book : null;
    const reason = info.alwaysOpen
      ? `Binance ${info.upstream} perpetual, trades every day`
      : market.isOpen ? `Binance ${info.upstream} perpetual, tracks spot gold` : 'Spot gold closed; perpetual still trades, signals paused';
    const dataset: MarketDatasetResponse = {
      symbol, timeframe, candles, provider: 'binance', providerName: info.providerName, isDemo: false,
      isStale: false, fetchedAt: Date.now(), providerHealth: [], liveState, digits: 2, quoteType: 'PROVIDER_OHLC_CLOSE',
      marketStatus: { ...market, reason },
      quote: {
        symbol, price: last, bid: book?.bid, ask: book?.ask, open, high: Number(t.highPrice ?? bar.high), low: Number(t.lowPrice ?? bar.low), previousClose: open, change, changePercent: open > 0 ? (change / open) * 100 : 0,
        timestamp: Math.max(bar.time, feed.last?.timestamp ?? 0), provider: 'binance', providerName: info.providerName, isDemo: false, isDelayed: false, freshnessStatus: market.isOpen ? 'FRESH' : 'MARKET_CLOSED',
      },
    };
    const merged = mergeStreamSnapshot(dataset, feed.datasets.get(timeframe), now);
    feed.datasets.set(timeframe, merged);
    return { ...merged, candles: merged.candles.slice(-limit) };
  } catch (error) {
    const status = error instanceof FeedError ? error.status : 'DISCONNECTED';
    if (!previous) throw new FeedError(status);
    return { ...previous, isStale: true, liveState: status, marketStatus: { ...previous.marketStatus, isOpen: false, sessionName: status, nextEventLabel: 'Reconnecting to Binance' }, quote: { ...previous.quote, isDelayed: true, freshnessStatus: 'STALE' }, candles: previous.candles.slice(-limit) };
  }
}

export function cachedBinanceDataset(timeframe: Timeframe, symbol: DeskSymbol = DEFAULT_SYMBOL) { return shared.feeds.get(symbol)?.datasets.get(timeframe); }
export function latestBinanceBook(symbol: DeskSymbol = DEFAULT_SYMBOL) { return shared.feeds.get(symbol)?.book ?? null; }

function receive(symbol: DeskSymbol, feed: Feed, tick: ProviderTick) {
  const providerName = DESK_SYMBOLS[symbol].providerName;
  for (const [key, data] of feed.datasets) {
    let next = applyProviderTick(data, tick);
    if (feed.book && next !== data) next = { ...next, quote: { ...next.quote, bid: feed.book.bid, ask: feed.book.ask, providerName, provider: 'binance' } };
    feed.datasets.set(key, next);
  }
}

/** At most ~5 broadcasts per second; the newest tick always wins. */
function publish(symbol: DeskSymbol, feed: Feed, tick: ProviderTick) {
  feed.queued = tick;
  if (feed.flush) return;
  const wait = Math.max(0, 200 - (Date.now() - feed.lastSentAt));
  feed.flush = setTimeout(() => {
    feed.flush = null;
    const next = feed.queued;
    feed.queued = null;
    if (!next) return;
    feed.lastSentAt = Date.now();
    receive(symbol, feed, next);
    for (const fn of feed.listeners) fn(next, 'STREAMING');
  }, wait);
}

function handle(symbol: DeskSymbol, feed: Feed, kind: 'trade' | 'book', raw: unknown) {
  // Bitcoin's order book changes hundreds of times a second; bid/ask only need to be fresh, not complete.
  if (kind === 'book' && feed.book && Date.now() - feed.book.at < 150) return;
  try {
    const msg = JSON.parse(String(raw)) as { data?: Record<string, unknown> };
    const d = msg.data;
    if (!d) return;
    if (kind === 'book') {
      const bid = Number(d.b), ask = Number(d.a);
      if (bid > 0 && ask >= bid) feed.book = { bid, ask, at: Date.now() };
      return;
    }
    const price = Number(d.p);
    const timestamp = Math.floor(Number(d.T) / 1000);
    const now = Date.now() / 1000;
    if (!(price > 0) || !Number.isInteger(timestamp) || timestamp > now + 5 || now - timestamp > 60) return;
    if (feed.last && feed.last.timestamp === timestamp && feed.last.price === price) return;
    const tick = { symbol, timestamp, price };
    feed.last = tick;
    publish(symbol, feed, tick);
  } catch { /* malformed frames never change prices */ }
}

/** Trades (price) and book (bid/ask) live on separate Binance routes; either dropping reconnects both. */
function connect(symbol: DeskSymbol) {
  const feed = feedOf(symbol);
  if (!feed.listeners.size || feed.sockets.length) return;
  const stream = DESK_SYMBOLS[symbol].upstream.toLowerCase();
  const routes = [
    { url: `wss://fstream.binance.com/market/stream?streams=${stream}@aggTrade`, kind: 'trade' },
    { url: `wss://fstream.binance.com/public/stream?streams=${stream}@bookTicker`, kind: 'book' },
  ] as const;
  const sockets: WebSocket[] = [];
  const seen = { trade: Date.now(), book: Date.now() };
  let closed = false;
  let guard: ReturnType<typeof setInterval> | null = null;
  const down = () => {
    if (closed) return;
    closed = true;
    if (guard) clearInterval(guard);
    for (const s of sockets) { try { s.close(); } catch { /* already closed */ } }
    if (feed.sockets === sockets) feed.sockets = [];
    for (const fn of feed.listeners) fn(null, 'DISCONNECTED');
    schedule(symbol);
  };
  for (const route of routes) {
    let ws: WebSocket;
    try { ws = new WebSocket(route.url); } catch { down(); return; }
    sockets.push(ws);
    const handshake = setTimeout(() => { if (ws.readyState !== WebSocket.OPEN) down(); }, 10000);
    ws.onopen = () => { clearTimeout(handshake); feed.attempt = 0; seen[route.kind] = Date.now(); };
    ws.onmessage = (event) => { seen[route.kind] = Date.now(); handle(symbol, feed, route.kind, event.data); };
    ws.onerror = () => down();
    ws.onclose = () => { clearTimeout(handshake); down(); };
  }
  // A silent socket is a dead socket: one timer checks both routes instead of re-arming a timer on every message.
  guard = setInterval(() => { const now = Date.now(); if (now - seen.trade > 120000 || now - seen.book > 30000) down(); }, 5000);
  feed.sockets = sockets;
}

function schedule(symbol: DeskSymbol) {
  const feed = feedOf(symbol);
  if (feed.timer || !feed.listeners.size) return;
  const delay = Math.min(30000, 500 * 2 ** feed.attempt++);
  feed.timer = setTimeout(() => { feed.timer = null; connect(symbol); }, delay);
}

export function subscribeBinanceStream(listener: Listener, symbol: DeskSymbol = DEFAULT_SYMBOL) {
  const feed = feedOf(symbol);
  feed.listeners.add(listener);
  if (!feed.sockets.length && !feed.timer) connect(symbol);
  if (feed.last) listener(feed.last, 'STREAMING');
  return () => {
    feed.listeners.delete(listener);
    if (!feed.listeners.size) {
      if (feed.timer) clearTimeout(feed.timer);
      feed.timer = null;
      const sockets = feed.sockets;
      feed.sockets = [];
      for (const s of sockets) { try { s.close(); } catch { /* already closed */ } }
    }
  };
}
