/**
 * Exness Trader API for a MEMBER's own account: read the account, and (with a Full access key) open,
 * protect and close positions. Separate from the price feed on purpose: the feed uses the super admin's
 * read-only key and never trades; this client uses the key a member connected for auto trade.
 *
 * Contract: https://www.exness-api.com/openapi/trading.public.yaml (v1.0.2)
 *  - trading calls answer 202 with an operation id; the final result is read from the operation status
 *  - every write carries an idempotency key, so a retry can never open the same trade twice
 *  - no transfer or partnership endpoint is called from here, and a key should not carry those scopes
 */
import { createHash, sign as signEd25519, type KeyObject } from 'node:crypto';
import { DEFAULT_EXNESS_GATEWAY, ExnessError, normalizeGateway, parseExnessPrivateKey } from '@/lib/market/exnessFeed';

export { DEFAULT_EXNESS_GATEWAY, ExnessError, normalizeGateway, parseExnessPrivateKey };

/** Signed headers go to Exness's own hosts only, whatever discovery answers. */
const HOST_OK = /^[a-z0-9.-]+\.(exness\.com|exness-api\.com)$/i;
const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('base64url');

export interface TradeCredentials { apiKey: string; privateKey: KeyObject; accountId: string; gateway: string }
export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

/** `pathWithQuery` and `body` must be byte-for-byte what is sent. */
export function signedTradeHeaders(c: TradeCredentials, method: HttpMethod, pathWithQuery: string, body = '', idempotencyKey = '', now = Date.now()): Record<string, string> {
  const payload = JSON.stringify({ api_key: c.apiKey, idempotency_key: idempotencyKey, timestamp: now, sign_version: 1, method, path: pathWithQuery, body_hash: sha256(body) });
  const bytes = Buffer.from(payload, 'utf8');
  return {
    'EXN-API-KEY': c.apiKey,
    'EXN-IDEMPOTENCY-KEY': idempotencyKey,
    'EXN-TIMESTAMP': String(now),
    'EXN-SIGN-VERSION': '1',
    'EXN-DATA': bytes.toString('base64url'),
    'EXN-SIGN': signEd25519(null, bytes, c.privateKey).toString('base64url'),
    ...(body ? { 'Content-Type': 'application/json' } : {}),
  };
}

const root = globalThis as typeof globalThis & { goldvisionExnessTrade?: { hosts: Map<string, { host: string; at: number }> } };
const shared = (root.goldvisionExnessTrade ??= { hosts: new Map() });

async function call(c: TradeCredentials, host: string, method: HttpMethod, pathWithQuery: string, body?: unknown, idempotencyKey = ''): Promise<{ status: number; body: unknown }> {
  if (!HOST_OK.test(host)) throw new ExnessError('Exness answered with a host that is not on exness.com.');
  const text = body === undefined ? '' : JSON.stringify(body);
  let res: Response;
  try {
    res = await fetch(`https://${host}${pathWithQuery}`, { method, headers: signedTradeHeaders(c, method, pathWithQuery, text, idempotencyKey), ...(text ? { body: text } : {}), signal: AbortSignal.timeout(10_000), cache: 'no-store', redirect: 'error' });
  } catch { throw new ExnessError('Could not reach Exness.'); }
  const raw = await res.text();
  let parsed: unknown = null;
  try { parsed = raw ? JSON.parse(raw) : null; } catch { /* not JSON */ }
  if (!res.ok) {
    const e = parsed as { code?: number; error_message?: string; error_code?: string } | null;
    throw new ExnessError(e?.error_message ?? e?.error_code ?? `HTTP ${res.status}`, res.status, e?.code);
  }
  return { status: res.status, body: parsed };
}

async function accessPoint(c: TradeCredentials): Promise<string> {
  const key = `${c.gateway}|${c.accountId}|${c.apiKey}`;
  const hit = shared.hosts.get(key);
  if (hit && Date.now() - hit.at < 3_600_000) return hit.host;
  const path = `/v1/trading/access-point?account_id=${encodeURIComponent(c.accountId)}`;
  const answer = (await call(c, new URL(c.gateway).hostname, 'GET', path)).body as { access_point?: string } | null;
  const host = String(answer?.access_point ?? '').replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  if (!HOST_OK.test(host)) throw new ExnessError('Exness did not return a usable access point for this account.');
  shared.hosts.set(key, { host, at: Date.now() });
  return host;
}

async function request(c: TradeCredentials, method: HttpMethod, pathWithQuery: string, body?: unknown, idempotencyKey = ''): Promise<unknown> {
  const key = `${c.gateway}|${c.accountId}|${c.apiKey}`;
  try {
    return (await call(c, await accessPoint(c), method, pathWithQuery, body, idempotencyKey)).body;
  } catch (err) {
    // A moved account answers from a new host: forget the cached one so the next call rediscovers it.
    if (err instanceof ExnessError && (err.status === 404 || err.status === 421 || err.status === 0)) shared.hosts.delete(key);
    throw err;
  }
}

const path = (c: TradeCredentials, group: string, rest: string) => `/v1/${group}/accounts/${encodeURIComponent(c.accountId)}/${rest}`;
const num = (v: unknown): number | null => { const n = Number(v); return v !== null && v !== undefined && v !== '' && Number.isFinite(n) ? n : null; };

// --- reading -----------------------------------------------------------

export interface TradePosition { id: string; side: 'buy' | 'sell'; instrument: string; volume: number; openPrice: number | null; createdAt: number }
export interface TradeProtection { orderId: string; positionId: string; stopLoss: number | null; takeProfit: number | null }
export interface TradeSnapshot { balance: number; equity: number; usedMargin: number; positions: TradePosition[]; protections: TradeProtection[] }

export function parseSnapshot(body: unknown): TradeSnapshot {
  const b = (body ?? {}) as { account_state?: Record<string, unknown>; positions?: unknown; orders?: unknown };
  const state = b.account_state ?? {};
  const positions = (Array.isArray(b.positions) ? b.positions : []) as Array<Record<string, unknown>>;
  const orders = (Array.isArray(b.orders) ? b.orders : []) as Array<Record<string, unknown>>;
  return {
    balance: num(state.balance) ?? 0, equity: num(state.equity) ?? 0, usedMargin: num(state.used_margin) ?? 0,
    positions: positions.filter((p) => (p.state ?? 'open') === 'open' && (p.direction === 'buy' || p.direction === 'sell')).map((p) => ({
      id: String(p.position_id), side: p.direction as 'buy' | 'sell', instrument: String(p.instrument ?? ''), volume: num(p.volume) ?? 0, openPrice: num(p.open_price), createdAt: Date.parse(String(p.create_time ?? '')) || 0,
    })),
    // Stop loss and take profit live in "sltp" orders attached to a position.
    protections: orders.filter((o) => o.order_type === 'sltp' && o.position_id != null && (o.state === 'placed' || o.state === 'pending_new')).map((o) => ({
      orderId: String(o.order_id), positionId: String(o.position_id), stopLoss: num(o.stop_loss_price), takeProfit: num(o.take_profit_price),
    })),
  };
}

export const tradeSnapshot = async (c: TradeCredentials) => parseSnapshot(await request(c, 'GET', path(c, 'trading', 'snapshot')));

export interface AccountDetails { accountId: string; name: string; currency: string; leverage: string; tradeMode: string; status: string; executionMode: string }
export async function accountDetails(c: TradeCredentials): Promise<AccountDetails> {
  const b = ((await request(c, 'GET', path(c, 'configuration', 'account'))) ?? {}) as { account_id?: unknown; account_name?: unknown; settings?: Record<string, unknown> };
  const s = b.settings ?? {};
  return { accountId: String(b.account_id ?? c.accountId), name: String(b.account_name ?? ''), currency: String(s.currency ?? ''), leverage: String(s.leverage ?? ''), tradeMode: String(s.trade_mode ?? ''), status: String(s.account_status ?? ''), executionMode: String(s.execution_mode ?? '') };
}

export async function tradeInstruments(c: TradeCredentials): Promise<string[]> {
  const b = (await request(c, 'GET', path(c, 'configuration', 'instruments'))) as { instruments?: unknown } | null;
  return Array.isArray(b?.instruments) ? b.instruments.filter((x): x is string => typeof x === 'string') : [];
}

export interface InstrumentConditions { instrument: string; digits: number; contractSize: number; volumeMin: number; volumeMax: number; volumeStep: number; execMode: string; tradeMode: string }
export async function instrumentConditions(c: TradeCredentials, instrument: string): Promise<InstrumentConditions> {
  const b = ((await request(c, 'GET', path(c, 'configuration', `instruments/${encodeURIComponent(instrument)}/conditions`))) ?? {}) as Record<string, unknown>;
  return { instrument, digits: num(b.point_digits) ?? 2, contractSize: num(b.contract_size) ?? 0, volumeMin: num(b.volume_min) ?? 0.01, volumeMax: num(b.volume_max) ?? 0, volumeStep: num(b.volume_step) ?? 0.01, execMode: String(b.exec_mode ?? ''), tradeMode: String(b.trade_mode ?? '') };
}

/** A position-closing deal from the account history: the real close price and result. */
export interface ClosedDeal { positionId: string; price: number | null; profit: number | null; commission: number | null; time: number }

/** Closing deals between two times (UTC ms), oldest first. Read-only; a few pages at most. */
export async function closeDeals(c: TradeCredentials, fromMs: number, toMs = Date.now()): Promise<ClosedDeal[]> {
  const out: ClosedDeal[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 5; page++) {
    const query = cursor
      ? `?cursor=${encodeURIComponent(cursor)}&limit=200`
      : `?from=${encodeURIComponent(new Date(fromMs).toISOString())}&to=${encodeURIComponent(new Date(toMs).toISOString())}&deal_type=close&limit=200`;
    const b = (await request(c, 'GET', path(c, 'history', 'deals') + query)) as { items?: Array<{ event_time?: unknown; deal?: Record<string, unknown> }>; next_cursor?: unknown; has_more?: unknown } | null;
    for (const item of b?.items ?? []) {
      const d = item.deal ?? {};
      if (d.type !== 'close' || d.position_id == null) continue;
      const profit = (d.profit ?? null) as { amount?: unknown } | null;
      out.push({ positionId: String(d.position_id), price: num(d.price), profit: num(profit?.amount), commission: num(d.commission), time: Date.parse(String(d.create_time ?? item.event_time ?? '')) || 0 });
    }
    if (!b?.has_more || typeof b.next_cursor !== 'string' || !b.next_cursor) break;
    cursor = b.next_cursor;
  }
  return out;
}

// --- trading (used by the auto trade executor only) ----------------------

const price = (value: number, digits: number) => value.toFixed(Math.max(0, Math.min(8, digits)));
const lots = (value: number) => String(Math.round(value * 1000) / 1000);
const operationId = (body: unknown) => { const id = (body as { operation_id?: unknown } | null)?.operation_id; return id == null ? null : String(id); };

/** Market order with its stop and target set at the broker from the first moment. Returns the operation id to follow. */
export async function openPosition(c: TradeCredentials, input: { instrument: string; side: 'buy' | 'sell'; volume: number; stopLoss: number; takeProfit: number; digits: number; idempotencyKey: string }): Promise<string | null> {
  const body = { instrument: input.instrument, side: input.side, volume: lots(input.volume), stop_loss_price: price(input.stopLoss, input.digits), take_profit_price: price(input.takeProfit, input.digits) };
  return operationId(await request(c, 'POST', path(c, 'trading', 'positions'), body, input.idempotencyKey));
}

/** Full close when `volume` is omitted. */
export async function closePosition(c: TradeCredentials, positionId: string, idempotencyKey: string, volume?: number): Promise<string | null> {
  const query = volume ? `?volume=${encodeURIComponent(lots(volume))}` : '';
  return operationId(await request(c, 'DELETE', path(c, 'trading', `positions/${encodeURIComponent(positionId)}${query}`), undefined, idempotencyKey));
}

/** Change the stop and/or target of a protection order that already exists. */
export async function modifyProtection(c: TradeCredentials, orderId: string, change: { stopLoss?: number; takeProfit?: number }, digits: number, idempotencyKey: string): Promise<string | null> {
  const body = { ...(change.stopLoss != null ? { stop_loss_price: price(change.stopLoss, digits) } : {}), ...(change.takeProfit != null ? { take_profit_price: price(change.takeProfit, digits) } : {}) };
  return operationId(await request(c, 'PATCH', path(c, 'trading', `orders/${encodeURIComponent(orderId)}`), body, idempotencyKey));
}

export interface OperationStatus { status: 'pending' | 'confirmed' | 'rejected' | 'failed'; error: string | null }
export async function operationStatus(c: TradeCredentials, id: string): Promise<OperationStatus> {
  const b = ((await request(c, 'GET', path(c, 'trading', `operations/${encodeURIComponent(id)}`))) ?? {}) as { status?: unknown; error_code?: unknown; error_message?: unknown };
  const status = b.status === 'confirmed' || b.status === 'rejected' || b.status === 'failed' ? b.status : 'pending';
  return { status, error: b.error_message != null || b.error_code != null ? String(b.error_message ?? b.error_code) : null };
}
