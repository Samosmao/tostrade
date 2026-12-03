/**
 * Exness Trader API as a price feed: the member's own broker prices, read with a READ-ONLY key.
 * Candles come from signed REST calls, live bid/ask from one signed WebSocket.
 * This module never places, changes or closes an order, and never calls a transfer endpoint.
 *
 * Contract: https://www.exness-api.com/openapi/trading.public.yaml (v1.0.2)
 *  - every request carries EXN-* headers; EXN-SIGN is an Ed25519 signature of the decoded EXN-DATA bytes
 *  - the account's host ("access point") is discovered through the gateway first
 */
import { createHash, createPrivateKey, sign as signEd25519, type KeyObject } from 'node:crypto';
import { prisma } from '@/lib/db/prisma';
import { decryptSecret } from '@/lib/security/encryption';
import { TIMEFRAME_METADATA, type MarketDatasetResponse, type OHLCVCandle, OHLCVCandleSchema, type Timeframe } from '@/types/market';
import { getMarketStatus } from './calendar';
import { applyProviderTick, mergeStreamSnapshot, type ProviderTick } from './streamCandles';
import { DESK_SYMBOL_IDS, DESK_SYMBOLS, type DeskSymbol } from './symbols';
import { FeedError } from './twelveDataLive';

export const DEFAULT_EXNESS_GATEWAY = 'https://api.exness.com';
/** Only Exness's own hosts are ever contacted with the signed headers, whatever the gateway or discovery answers. */
const HOST_OK = /^[a-z0-9.-]+\.(exness\.com|exness-api\.com)$/i;
const EMPTY_BODY_HASH = createHash('sha256').update('').digest('base64url');
const TF: Record<Timeframe, string> = { M1: 'M1', M5: 'M5', M15: 'M15', M30: 'M30', H1: 'H1', H4: 'H4', D1: 'D1', W1: 'W1' };

export class ExnessError extends Error {
  constructor(message: string, public status = 0, public code?: number) { super(message); }
}

export interface ExnessCredentials { apiKey: string; privateKey: KeyObject; accountId: string; gateway: string }
export interface ExnessConfig extends ExnessCredentials { instruments: Partial<Record<DeskSymbol, string>> }

/** Exness issues 128 hex characters (32-byte seed + 32-byte public key); a self-made key is an unencrypted PKCS#8 PEM. */
export function parseExnessPrivateKey(secret: string): KeyObject {
  const text = secret.trim();
  if (text.includes('BEGIN')) return createPrivateKey(text);
  const hex = text.replace(/\s+/g, '');
  if (!/^[0-9a-fA-F]+$/.test(hex) || (hex.length !== 128 && hex.length !== 64)) throw new ExnessError('The secret key must be the 128 hex characters Exness shows once, or a PKCS#8 PEM.');
  const seed = Buffer.from(hex.slice(0, 64), 'hex');
  // PKCS#8 wrapper for a raw Ed25519 seed.
  return createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
}

export function normalizeGateway(value: string): string {
  const raw = value.trim() || DEFAULT_EXNESS_GATEWAY;
  const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  if (url.protocol !== 'https:' || !HOST_OK.test(url.hostname)) throw new ExnessError('The API host must be an https address on exness.com or exness-api.com (copy it from the DNS widget in Key Management).');
  return `https://${url.hostname}`;
}

/** Signed GET headers. `pathWithQuery` must be byte-for-byte what is sent. */
export function signedHeaders(c: ExnessCredentials, pathWithQuery: string): Record<string, string> {
  const timestamp = Date.now();
  const payload = JSON.stringify({ api_key: c.apiKey, idempotency_key: '', timestamp, sign_version: 1, method: 'GET', path: pathWithQuery, body_hash: EMPTY_BODY_HASH });
  const bytes = Buffer.from(payload, 'utf8');
  return {
    'EXN-API-KEY': c.apiKey,
    'EXN-IDEMPOTENCY-KEY': '',
    'EXN-TIMESTAMP': String(timestamp),
    'EXN-SIGN-VERSION': '1',
    'EXN-DATA': bytes.toString('base64url'),
    'EXN-SIGN': signEd25519(null, bytes, c.privateKey).toString('base64url'),
  };
}

type Listener = (tick: ProviderTick | null, status?: string) => void;
type SymbolFeed = {
  datasets: Map<Timeframe, MarketDatasetResponse>;
  listeners: Set<Listener>;
  last: ProviderTick | null;
  book: { bid: number; ask: number; at: number } | null;
  lastSentAt: number;
  queued: ProviderTick | null;
  flush: ReturnType<typeof setTimeout> | null;
};
type Shared = {
  config: { value: ExnessConfig | null; at: number } | null;
  accessPoint: { host: string; key: string; at: number } | null;
  maxCandles: { value: number; key: string; at: number } | null;
  cache: Map<string, { value: unknown; expires: number; at: number }>;
  pending: Map<string, Promise<unknown>>;
  /** Requests leave one at a time with a gap, to stay under the account's REST limit (2 candle calls a second). */
  gate: Promise<void>;
  lastCallAt: number;
  feeds: Map<DeskSymbol, SymbolFeed>;
  socket: WebSocket | null;
  connecting: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  guard: ReturnType<typeof setInterval> | null;
  attempt: number;
  seenAt: number;
  health: { fails: number; downUntil: number; lastError: string; lastOkAt: number; countMode: 'back' | 'forward' };
};
const root = globalThis as typeof globalThis & { goldvisionExness?: Shared };
const shared = (root.goldvisionExness ??= {
  config: null, accessPoint: null, maxCandles: null, cache: new Map(), pending: new Map(), gate: Promise.resolve(), lastCallAt: 0, feeds: new Map(),
  socket: null, connecting: false, timer: null, guard: null, attempt: 0, seenAt: 0,
  health: { fails: 0, downUntil: 0, lastError: '', lastOkAt: 0, countMode: 'back' },
});

function feedOf(symbol: DeskSymbol): SymbolFeed {
  let f = shared.feeds.get(symbol);
  if (!f) { f = { datasets: new Map(), listeners: new Set(), last: null, book: null, lastSentAt: 0, queued: null, flush: null }; shared.feeds.set(symbol, f); }
  return f;
}

/** Saved, enabled configuration, or null. Re-read at most every 20 s so the standby copy follows the admin's changes. */
export async function loadExnessConfig(): Promise<ExnessConfig | null> {
  if (shared.config && Date.now() - shared.config.at < 20_000) return shared.config.value;
  let value: ExnessConfig | null = null;
  try {
    const row = await prisma.exnessFeedConfig.findUnique({ where: { id: 'default' } });
    if (row && row.enabled && row.apiKey && row.encryptedSecret && row.accountId) {
      const instruments: Partial<Record<DeskSymbol, string>> = {};
      if (row.goldInstrument) instruments['XAU/USD'] = row.goldInstrument;
      if (row.btcInstrument) instruments['BTC/USD'] = row.btcInstrument;
      value = { apiKey: row.apiKey, privateKey: parseExnessPrivateKey(decryptSecret(row.encryptedSecret)), accountId: row.accountId, gateway: normalizeGateway(row.gatewayHost), instruments };
    }
  } catch (err) {
    // A database blip keeps the last known configuration; a broken key simply means "not configured".
    if (shared.config) return shared.config.value;
    shared.health.lastError = err instanceof Error ? err.message.slice(0, 160) : 'Could not read the Exness configuration.';
  }
  const before = shared.config?.value;
  shared.config = { value, at: Date.now() };
  // Different key, account or instruments: drop everything learned for the old one.
  if ((before?.apiKey ?? '') !== (value?.apiKey ?? '') || (before?.accountId ?? '') !== (value?.accountId ?? '') || JSON.stringify(before?.instruments ?? {}) !== JSON.stringify(value?.instruments ?? {})) resetExnessRuntime();
  return value;
}

export function invalidateExnessConfig() { shared.config = null; }

function resetExnessRuntime() {
  shared.accessPoint = null;
  shared.maxCandles = null;
  shared.cache.clear();
  shared.health.fails = 0;
  shared.health.downUntil = 0;
  for (const f of shared.feeds.values()) { f.datasets.clear(); f.last = null; f.book = null; }
  closeSocket();
}

async function signedGet(c: ExnessCredentials, host: string, pathWithQuery: string): Promise<unknown> {
  if (!HOST_OK.test(host)) throw new ExnessError('Exness answered with a host that is not on exness.com.');
  let res: Response;
  try {
    res = await fetch(`https://${host}${pathWithQuery}`, { headers: signedHeaders(c, pathWithQuery), signal: AbortSignal.timeout(10_000), cache: 'no-store', redirect: 'error' });
  } catch { throw new ExnessError('Could not reach Exness.'); }
  const text = await res.text();
  let body: unknown = null;
  try { body = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) {
    const e = body as { code?: number; error_message?: string } | null;
    throw new ExnessError(e?.error_message ?? `HTTP ${res.status}`, res.status, e?.code);
  }
  return body;
}

async function accessPoint(c: ExnessCredentials): Promise<string> {
  const key = `${c.gateway}|${c.accountId}|${c.apiKey}`;
  if (shared.accessPoint && shared.accessPoint.key === key && Date.now() - shared.accessPoint.at < 3_600_000) return shared.accessPoint.host;
  const body = (await signedGet(c, new URL(c.gateway).hostname, `/v1/trading/access-point?account_id=${encodeURIComponent(c.accountId)}`)) as { access_point?: string } | null;
  const host = String(body?.access_point ?? '').replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  if (!HOST_OK.test(host)) throw new ExnessError('Exness did not return a usable access point for this account.');
  shared.accessPoint = { host, key, at: Date.now() };
  return host;
}

const accountPath = (c: ExnessCredentials, group: string, rest: string) => `/v1/${group}/accounts/${encodeURIComponent(c.accountId)}/${rest}`;

/** Measured on the owner's account: 2 candle requests per second, 15 requests per second in all. */
const REQUEST_SPACING_MS = 600;
function throttled<T>(run: () => Promise<T>): Promise<T> {
  const turn = shared.gate.then(async () => {
    const wait = REQUEST_SPACING_MS - (Date.now() - shared.lastCallAt);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    shared.lastCallAt = Date.now();
  });
  shared.gate = turn.catch(() => undefined);
  return turn.then(run);
}

async function api(c: ExnessCredentials, pathWithQuery: string): Promise<unknown> {
  try {
    const host = await accessPoint(c);
    return await throttled(() => signedGet(c, host, pathWithQuery));
  } catch (err) {
    // A moved account answers from a new host: forget the cached one so the next call rediscovers it.
    if (err instanceof ExnessError && (err.status === 404 || err.status === 421 || err.status === 0)) shared.accessPoint = null;
    throw err;
  }
}

export async function exnessInstruments(c: ExnessCredentials): Promise<string[]> {
  const body = (await api(c, accountPath(c, 'configuration', 'instruments'))) as { instruments?: unknown } | null;
  return Array.isArray(body?.instruments) ? body.instruments.filter((x): x is string => typeof x === 'string') : [];
}

type CandleLimits = { maxCandles: number | null; rate: string; restGlobal: string; websocket: string };
export async function exnessLimits(c: ExnessCredentials): Promise<CandleLimits> {
  const body = (await api(c, accountPath(c, 'configuration', 'limits'))) as { limits?: { rest?: { global_account_rate?: { limit?: number; window_seconds?: number }; methods?: Array<{ api_operation_id?: string; rate_limit?: { limit?: number; window_seconds?: number }; limits?: { max_candles_per_request?: number } }> }; websocket?: { global_account_limits?: { max_active_connections?: number } } } } | null;
  const method = body?.limits?.rest?.methods?.find((m) => m.api_operation_id === 'getCandleHistory');
  const g = body?.limits?.rest?.global_account_rate;
  return {
    maxCandles: method?.limits?.max_candles_per_request ?? null,
    rate: method?.rate_limit ? `${method.rate_limit.limit} per ${method.rate_limit.window_seconds}s` : 'not stated',
    restGlobal: g ? `${g.limit} per ${g.window_seconds}s` : 'not stated',
    websocket: body?.limits?.websocket?.global_account_limits?.max_active_connections != null ? `${body.limits.websocket.global_account_limits.max_active_connections} connections` : 'not stated',
  };
}

async function maxCandles(c: ExnessCredentials): Promise<number> {
  const key = `${c.accountId}|${c.apiKey}`;
  if (shared.maxCandles && shared.maxCandles.key === key && Date.now() - shared.maxCandles.at < 3_600_000) return shared.maxCandles.value;
  let value = 500;
  try { value = (await exnessLimits(c)).maxCandles ?? 500; } catch { /* keep the conservative default */ }
  shared.maxCandles = { value, key, at: Date.now() };
  return value;
}

function toCandles(body: unknown, timeframe: Timeframe, now: number): OHLCVCandle[] {
  const rows = (body as { candles?: unknown } | null)?.candles;
  if (!Array.isArray(rows)) throw new ExnessError('Exness returned no candle list.');
  const seconds = TIMEFRAME_METADATA[timeframe].seconds;
  const seen = new Map<number, OHLCVCandle>();
  for (const row of rows as Array<Record<string, unknown>>) {
    const time = Math.floor(Date.parse(String(row.time ?? '')) / 1000);
    const side = (row.bid ?? row) as Record<string, unknown>; // price_type=bid gives flat rows; "both" nests them
    const parsed = OHLCVCandleSchema.safeParse({ time, open: Number(side.open), high: Number(side.high), low: Number(side.low), close: Number(side.close), volume: Number(row.volume ?? 0), isConfirmed: time + seconds <= now });
    if (parsed.success && time <= now) seen.set(time, parsed.data);
  }
  return [...seen.values()].sort((a, b) => a.time - b.time);
}

/**
 * The newest `count` bid candles (bid is what an MT5 chart draws). The contract allows a negative count
 * ("bidirectional") to read backwards from `from`; if a server refuses that, a forward read from an earlier
 * start is used instead and remembered.
 */
export async function exnessCandles(c: ExnessCredentials, instrument: string, timeframe: Timeframe, count: number): Promise<OHLCVCandle[]> {
  const now = Math.floor(Date.now() / 1000);
  const seconds = TIMEFRAME_METADATA[timeframe].seconds;
  const n = Math.max(2, Math.min(count, await maxCandles(c)));
  const base = `${accountPath(c, 'market-data', 'candles')}?instrument=${encodeURIComponent(instrument)}&price_type=bid&timeframe=${TF[timeframe]}`;
  const iso = (sec: number) => encodeURIComponent(new Date(sec * 1000).toISOString().replace('.000Z', 'Z'));
  const back = () => api(c, `${base}&from=${iso(now + seconds)}&count=-${n}`);
  // Forward: start far enough back to cover weekend gaps, then keep the newest rows.
  const forward = () => api(c, `${base}&from=${iso(now - Math.ceil(n * seconds * 0.98))}&count=${n}`);
  const order = shared.health.countMode === 'back' ? [back, forward] : [forward, back];
  let lastError: unknown = null;
  for (const [i, attempt] of order.entries()) {
    try {
      const candles = toCandles(await attempt(), timeframe, now);
      if (candles.length) {
        if (i === 1) shared.health.countMode = shared.health.countMode === 'back' ? 'forward' : 'back';
        return candles.slice(-n);
      }
    } catch (err) {
      lastError = err;
      // Only a "bad parameters" answer is worth a second shape; auth, rate-limit and outage errors are not.
      if (!(err instanceof ExnessError) || err.status !== 400) throw err;
    }
  }
  throw lastError instanceof Error ? lastError : new ExnessError('Exness returned no candles for this instrument.');
}

/** How long a failed refresh may be answered with the last good candles. Live ticks keep the newest bar moving meanwhile. */
const STALE_OK_MS = 3 * 60_000;
async function cachedJson<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const hit = shared.cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value as T;
  const running = shared.pending.get(key);
  if (running) return running as Promise<T>;
  const promise = load()
    .then((value) => { if (shared.cache.size > 128) shared.cache.clear(); shared.cache.set(key, { value, expires: Date.now() + ttl, at: Date.now() }); return value; })
    .catch((err) => {
      // A rate limit or a blip must not throw away good data that is a minute old.
      if (hit && Date.now() - hit.at < STALE_OK_MS) { hit.expires = Date.now() + 5000; return hit.value as T; }
      throw err;
    });
  shared.pending.set(key, promise);
  try { return await promise; } finally { shared.pending.delete(key); }
}

/**
 * How long fetched candles are reused. Closed candles never change and the forming one is kept current by the
 * tick stream, so history only needs re-reading about as often as a new candle can close.
 */
const CANDLE_TTL_MS: Record<Timeframe, number> = { M1: 10_000, M5: 20_000, M15: 30_000, M30: 45_000, H1: 60_000, H4: 120_000, D1: 300_000, W1: 300_000 };

export const exnessProviderName = (instrument: string) => `Exness ${instrument} (your broker)`;

/** True while Exness is configured for this symbol and has not just failed several times in a row. */
export async function exnessServes(symbol: DeskSymbol): Promise<boolean> {
  const c = await loadExnessConfig();
  return Boolean(c?.instruments[symbol]) && Date.now() >= shared.health.downUntil;
}

function noteFailure(err: unknown) {
  const h = shared.health;
  h.lastError = err instanceof Error ? err.message.slice(0, 160) : 'failed';
  // Being asked to slow down is not an outage: the request queue and the candle cache deal with it.
  if (err instanceof ExnessError && err.status === 429) return;
  if (++h.fails >= 3) {
    h.fails = 0;
    h.downUntil = Date.now() + 5 * 60_000;
    console.warn(`[ExnessFeed] three failures in a row (${h.lastError}); using the Binance feed for 5 minutes`);
  }
}

/** Candles and quote for one desk symbol from Exness. Throws when Exness cannot serve it; the caller decides about a fallback. */
export async function getExnessDataset(options: { symbol: DeskSymbol; timeframe: Timeframe; limit?: number }): Promise<MarketDatasetResponse> {
  const { symbol, timeframe } = options;
  const c = await loadExnessConfig();
  const instrument = c?.instruments[symbol];
  if (!c || !instrument) throw new FeedError('DISCONNECTED');
  const feed = feedOf(symbol);
  const limit = Math.min(500, Math.max(30, options.limit ?? 250));
  const now = Math.floor(Date.now() / 1000);
  try {
    const [candles, daily] = await Promise.all([
      cachedJson(`c:${instrument}:${timeframe}`, CANDLE_TTL_MS[timeframe], () => exnessCandles(c, instrument, timeframe, 500)),
      cachedJson(`d:${instrument}`, 5 * 60_000, () => exnessCandles(c, instrument, 'D1', 2)).catch(() => [] as OHLCVCandle[]),
    ]);
    if (!candles.length) throw new FeedError('STALE_DATA');
    const market = getMarketStatus(symbol);
    const bar = candles.at(-1)!;
    const day = daily.at(-1);
    const last = feed.last && feed.last.timestamp >= bar.time ? feed.last.price : bar.close;
    const open = day?.open ?? candles[0]!.open;
    const change = last - open;
    const book = feed.book && Date.now() - feed.book.at < 10_000 ? feed.book : null;
    const providerName = exnessProviderName(instrument);
    const dataset: MarketDatasetResponse = {
      symbol, timeframe, candles, provider: 'exness', providerName, isDemo: false,
      isStale: false, fetchedAt: Date.now(), providerHealth: [], liveState: market.isOpen ? 'MARKET_OPEN' : 'MARKET_CLOSED', digits: 2, quoteType: 'PROVIDER_OHLC_CLOSE',
      marketStatus: { ...market, reason: market.isOpen ? `${instrument} prices from your Exness account` : `${instrument} is closed at the broker` },
      quote: {
        symbol, price: last, bid: book?.bid, ask: book?.ask, open, high: Math.max(day?.high ?? bar.high, last), low: Math.min(day?.low ?? bar.low, last), previousClose: open, change, changePercent: open > 0 ? (change / open) * 100 : 0,
        timestamp: Math.max(bar.time, feed.last?.timestamp ?? 0), provider: 'exness', providerName, isDemo: false, isDelayed: false, freshnessStatus: market.isOpen ? 'FRESH' : 'MARKET_CLOSED',
      },
    };
    const merged = mergeStreamSnapshot(dataset, feed.datasets.get(timeframe), now);
    feed.datasets.set(timeframe, merged);
    shared.health.fails = 0;
    shared.health.lastOkAt = Date.now();
    return { ...merged, candles: merged.candles.slice(-limit) };
  } catch (err) {
    noteFailure(err);
    if (err instanceof ExnessError && err.status === 429) throw new FeedError('RATE_LIMITED');
    throw err instanceof FeedError ? err : new FeedError('DISCONNECTED');
  }
}

export function cachedExnessDataset(timeframe: Timeframe, symbol: DeskSymbol) { return shared.feeds.get(symbol)?.datasets.get(timeframe); }

function publish(symbol: DeskSymbol, feed: SymbolFeed, tick: ProviderTick) {
  feed.queued = tick;
  if (feed.flush) return;
  feed.flush = setTimeout(() => {
    feed.flush = null;
    const next = feed.queued;
    feed.queued = null;
    if (!next) return;
    feed.lastSentAt = Date.now();
    for (const [key, data] of feed.datasets) {
      let updated = applyProviderTick(data, next);
      if (feed.book && updated !== data) updated = { ...updated, quote: { ...updated.quote, bid: feed.book.bid, ask: feed.book.ask } };
      feed.datasets.set(key, updated);
    }
    for (const fn of feed.listeners) fn(next, 'STREAMING');
  }, Math.max(0, 200 - (Date.now() - feed.lastSentAt)));
}

function closeSocket() {
  if (shared.guard) clearInterval(shared.guard);
  shared.guard = null;
  const ws = shared.socket;
  shared.socket = null;
  if (ws) { try { ws.close(); } catch { /* already closed */ } }
}

const anyListeners = () => [...shared.feeds.values()].some((f) => f.listeners.size > 0);

function schedule() {
  if (shared.timer || !anyListeners()) return;
  const delay = Math.min(60_000, 1000 * 2 ** shared.attempt++);
  shared.timer = setTimeout(() => { shared.timer = null; void connect(); }, delay);
}

/** One signed socket carries the ticks of every configured instrument. */
async function connect() {
  if (shared.socket || shared.connecting || !anyListeners()) return;
  shared.connecting = true;
  try {
    const c = await loadExnessConfig();
    if (!c) return;
    const bySymbol = DESK_SYMBOL_IDS.filter((s) => c.instruments[s]);
    const byInstrument = new Map(bySymbol.map((s) => [c.instruments[s]!.toUpperCase(), s]));
    if (!bySymbol.length) return;
    const host = await accessPoint(c);
    const path = accountPath(c, 'server-events', 'ws/ticks');
    // Node's built-in WebSocket accepts handshake headers; the DOM typing does not know that.
    const Socket = WebSocket as unknown as new (url: string, init: { protocols: string[]; headers: Record<string, string> }) => WebSocket;
    const ws = new Socket(`wss://${host}${path}`, { protocols: ['exness-ws-protocol'], headers: signedHeaders(c, path) });
    shared.socket = ws;
    shared.seenAt = Date.now();
    const down = (why: string) => {
      if (shared.socket !== ws) return;
      closeSocket();
      shared.health.lastError = `Tick stream: ${why}`.slice(0, 160);
      for (const s of bySymbol) for (const fn of feedOf(s).listeners) fn(null, 'DISCONNECTED');
      schedule();
    };
    ws.onopen = () => {
      shared.seenAt = Date.now();
      ws.send(JSON.stringify({ id: `gv-ticks-${Date.now()}`, subscribe: { event: 'ticks', instruments: bySymbol.map((s) => c.instruments[s]!) } }));
    };
    ws.onmessage = (event) => {
      shared.seenAt = Date.now();
      try {
        const m = JSON.parse(String(event.data)) as { instrument?: string; bid?: number; ask?: number; timestamp?: string; code?: number; error_message?: string };
        if (m.error_message && m.code != null) { down(m.error_message); return; }
        const symbol = m.instrument ? byInstrument.get(m.instrument.toUpperCase()) : undefined;
        const bid = Number(m.bid), ask = Number(m.ask);
        if (!symbol || !(bid > 0)) return;
        shared.attempt = 0;
        const feed = feedOf(symbol);
        if (ask >= bid) feed.book = { bid, ask, at: Date.now() };
        const parsed = Math.floor(Date.parse(String(m.timestamp ?? '')) / 1000);
        const nowSec = Math.floor(Date.now() / 1000);
        // A tick without a usable time is stamped on arrival; an old one (the "last tick" sent on subscribe while closed) is dropped by the candle layer.
        const timestamp = Number.isFinite(parsed) && parsed <= nowSec + 5 ? parsed : nowSec;
        if (feed.last && feed.last.timestamp === timestamp && feed.last.price === bid) return;
        const tick = { symbol, timestamp, price: bid };
        feed.last = tick;
        publish(symbol, feed, tick);
      } catch { /* malformed frames never change prices */ }
    };
    ws.onerror = () => down('connection error');
    ws.onclose = () => down('closed by Exness');
    // Silence is only suspicious while a subscribed market is open (gold sends nothing over the weekend).
    shared.guard = setInterval(() => {
      if (Date.now() - shared.seenAt > 120_000 && bySymbol.some((s) => getMarketStatus(s).isOpen)) down('no ticks for two minutes');
    }, 15_000);
  } catch (err) {
    shared.health.lastError = `Tick stream: ${err instanceof Error ? err.message : 'failed'}`.slice(0, 160);
    schedule();
  } finally {
    shared.connecting = false;
  }
}

export function subscribeExnessStream(listener: Listener, symbol: DeskSymbol) {
  const feed = feedOf(symbol);
  feed.listeners.add(listener);
  if (!shared.socket && !shared.timer) void connect();
  if (feed.last) listener(feed.last, 'STREAMING');
  return () => {
    feed.listeners.delete(listener);
    if (!anyListeners()) {
      if (shared.timer) clearTimeout(shared.timer);
      shared.timer = null;
      closeSocket();
    }
  };
}

export function exnessRuntimeStatus() {
  const h = shared.health;
  return { lastOkAt: h.lastOkAt || null, lastError: h.lastError, pausedUntil: h.downUntil > Date.now() ? h.downUntil : null, streaming: Boolean(shared.socket) && Date.now() - shared.seenAt < 120_000 };
}

/** Pick the account's own names for gold and bitcoin (plain, or with a suffix such as "m" on some account types). */
export function detectInstruments(names: readonly string[]): Partial<Record<DeskSymbol, string>> {
  const pick = (base: string) => names.filter((n) => n.toUpperCase().startsWith(base)).sort((a, b) => a.length - b.length)[0];
  const out: Partial<Record<DeskSymbol, string>> = {};
  const gold = pick('XAUUSD');
  const btc = pick('BTCUSD');
  if (gold) out['XAU/USD'] = gold;
  if (btc) out['BTC/USD'] = btc;
  return out;
}

export interface ExnessTestReport {
  ok: boolean;
  step: string;
  error?: string;
  accessPoint?: string;
  instrumentCount?: number;
  instruments?: Partial<Record<DeskSymbol, string>>;
  limits?: CandleLimits;
  samples?: Array<{ symbol: string; instrument: string; candles: number; lastTime: string; lastClose: number; volume: number }>;
}

/** Walk the whole read path once with the given credentials. Nothing is saved here and no secret is returned or logged. */
export async function testExness(c: ExnessCredentials): Promise<ExnessTestReport> {
  const report: ExnessTestReport = { ok: false, step: 'access point' };
  try {
    shared.accessPoint = null;
    report.accessPoint = await accessPoint(c);
    report.step = 'limits';
    report.limits = await exnessLimits(c);
    report.step = 'instrument list';
    const names = await exnessInstruments(c);
    report.instrumentCount = names.length;
    report.instruments = detectInstruments(names);
    if (!report.instruments['XAU/USD'] && !report.instruments['BTC/USD']) throw new ExnessError('This account lists neither XAUUSD nor BTCUSD.');
    report.step = 'candles';
    report.samples = [];
    for (const symbol of DESK_SYMBOL_IDS) {
      const instrument = report.instruments[symbol];
      if (!instrument) continue;
      const candles = await exnessCandles(c, instrument, 'M15', 20);
      const last = candles.at(-1)!;
      report.samples.push({ symbol: DESK_SYMBOLS[symbol].code, instrument, candles: candles.length, lastTime: new Date(last.time * 1000).toISOString(), lastClose: last.close, volume: last.volume ?? 0 });
    }
    report.ok = true;
    report.step = 'done';
  } catch (err) {
    report.error = err instanceof ExnessError ? `${err.message}${err.status ? ` (HTTP ${err.status})` : ''}` : err instanceof Error ? err.message.slice(0, 160) : 'failed';
  }
  console.info(`[ExnessFeed] test ${report.ok ? 'passed' : `failed at ${report.step}: ${report.error}`} | access point ${report.accessPoint ?? '-'} | instruments ${report.instrumentCount ?? '-'} ${JSON.stringify(report.instruments ?? {})} | limits ${JSON.stringify(report.limits ?? {})} | count mode ${shared.health.countMode} | samples ${JSON.stringify(report.samples ?? [])}`);
  return report;
}
