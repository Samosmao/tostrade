/**
 * Several API keys for one provider, used one after another.
 *
 * The admin pastes "key1, key2, key3". Requests start from a rotating key so the load spreads;
 * a key that answers 429 is rested for the provider's retry-after (default 60 s), a key that is
 * rejected (401/403) is rested for six hours, and the next key is tried at once. State is in
 * memory per server process, like the rate limiter — a restart simply starts fresh.
 *
 * Keys are never logged; callers report positions ("key 2 of 3"), not values.
 */

export const MAX_KEYS = 10;

/** Split a pasted list on commas, semicolons, whitespace or newlines; validate; keep order, drop repeats. */
export function parseKeyList(raw: string): string[] {
  const keys = [...new Set(raw.split(/[\s,;]+/).map((k) => k.trim()).filter(Boolean))];
  if (keys.length === 0) throw new Error('Paste at least one API key.');
  if (keys.length > MAX_KEYS) throw new Error(`Paste at most ${MAX_KEYS} keys.`);
  for (const k of keys) {
    if (k.length < 8 || k.length > 512 || !/^[\x21-\x7e]+$/.test(k)) throw new Error('One of the keys is not valid (8–512 printable characters, no spaces).');
  }
  return keys;
}

/** "3 keys · …abcd" for the admin screen. */
export function describeKeys(keys: string[]): string {
  const last = keys[0] ? `…${keys[0].slice(-4)}` : '';
  return keys.length === 1 ? last : `${keys.length} keys · ${last}`;
}

type KeyState = { restUntil: number; reason: 'rate_limit' | 'rejected' | null };
const pools = new Map<string, { cursor: number; keys: Map<string, KeyState> }>();

function pool(scope: string) {
  let p = pools.get(scope);
  if (!p) { p = { cursor: 0, keys: new Map() }; pools.set(scope, p); }
  return p;
}

/**
 * The order to try keys in: resting keys last, the rest rotated so consecutive calls
 * start from different keys. Always returns every key — a resting key may have recovered.
 */
export function keyOrder(scope: string, keys: string[], now = Date.now()): string[] {
  if (keys.length <= 1) return [...keys];
  const p = pool(scope);
  const start = p.cursor++ % keys.length;
  const rotated = [...keys.slice(start), ...keys.slice(0, start)];
  const ready = rotated.filter((k) => (p.keys.get(k)?.restUntil ?? 0) <= now);
  const resting = rotated.filter((k) => (p.keys.get(k)?.restUntil ?? 0) > now).sort((a, b) => p.keys.get(a)!.restUntil - p.keys.get(b)!.restUntil);
  return [...ready, ...resting];
}

export function keyRateLimited(scope: string, key: string, retryAfterSeconds?: number | null, now = Date.now()): void {
  const secs = retryAfterSeconds && Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0 ? Math.min(retryAfterSeconds, 15 * 60) : 60;
  pool(scope).keys.set(key, { restUntil: now + secs * 1000, reason: 'rate_limit' });
}

export function keyRejected(scope: string, key: string, now = Date.now()): void {
  pool(scope).keys.set(key, { restUntil: now + 6 * 60 * 60_000, reason: 'rejected' });
}

export function keyOk(scope: string, key: string): void {
  pool(scope).keys.delete(key);
}

/** 1-based position of a key in the admin's list, for messages. */
export function keyPosition(keys: string[], key: string): number {
  return keys.indexOf(key) + 1;
}

/** Retry-After header → seconds, or null. */
export function retryAfterSeconds(headers: Headers): number | null {
  const v = headers.get('retry-after');
  if (!v) return null;
  const n = Number(v);
  if (Number.isFinite(n)) return n;
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(1, Math.round((at - Date.now()) / 1000)) : null;
}

/** Tests only. */
export function resetKeyPools(): void { pools.clear(); }
