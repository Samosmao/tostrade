/**
 * Order-flow filter for the trend score engine: yesterday's value area from real traded volume.
 * A trading day starts at 22:00 UTC. Volume is spread evenly over each minute's range in $0.50 steps; the POC is the
 * step with the most volume and the value area grows out from it, heavier side first, until it holds 70% of the day.
 * A BUY is taken only while the M15 close is above yesterday's value-area high, a SELL only below its low.
 * Volume comes from Binance XAUUSDT futures (Exness reports ticks, not volume), and the rule compares Binance prices
 * with Binance levels, so the price gap between the two venues does not matter.
 */
export const VA = { bin: 0.5, share: 0.7, dayStartHour: 22 } as const;

export interface Minute { time: number; high: number; low: number; close: number; volume: number }
export interface ValueArea { session: number; poc: number; vah: number; val: number; volume: number }

/** The trading day a time (seconds) belongs to. */
export const sessionOf = (t: number) => Math.floor((t - VA.dayStartHour * 3600) / 86400);

/**
 * The last session with a real market open before `closeTime`'s own session. The trading day rolls at 22:00 UTC,
 * so simply going back one session lands on a dead session over the weekend: on Monday, day - 1 is the
 * Saturday-22:00-to-Sunday-22:00 session (no real market open at all), not Friday's live trading day. A session
 * is dead when it starts on a Friday or a Saturday (22:00 UTC); step back past those to the previous real
 * trading day (gold's own Friday close).
 */
export function previousTradingSession(closeTime: number): number {
  let day = sessionOf(closeTime - 60) - 1;
  while ([5, 6].includes(new Date((day * 86400 + VA.dayStartHour * 3600) * 1000).getUTCDay())) day--;
  return day;
}

/** Value area of one session's minutes. Null when there is no volume. */
export function valueArea(minutes: readonly Minute[], session: number): ValueArea | null {
  const bins = new Map<number, number>();
  let pocBin = 0, pocVol = -1, total = 0;
  for (const m of minutes) {
    if (!(m.volume > 0)) continue;
    const lo = Math.floor(m.low / VA.bin), hi = Math.floor(m.high / VA.bin);
    const share = m.volume / (hi - lo + 1);
    for (let b = lo; b <= hi; b++) {
      const v = (bins.get(b) ?? 0) + share;
      bins.set(b, v);
      if (v > pocVol) { pocVol = v; pocBin = b; }
    }
    total += m.volume;
  }
  if (!(total > 0)) return null;
  let lo = pocBin, hi = pocBin, acc = bins.get(pocBin) ?? 0;
  while (acc < total * VA.share) {
    const up = bins.get(hi + 1), down = bins.get(lo - 1);
    if (up === undefined && down === undefined) break;
    if (down === undefined || (up !== undefined && up >= down)) acc += bins.get(++hi)!;
    else acc += bins.get(--lo)!;
  }
  return { session, poc: (pocBin + 0.5) * VA.bin, vah: (hi + 1) * VA.bin, val: lo * VA.bin, volume: total };
}

/** Does yesterday's value area allow this trade? `close` must be a Binance price. */
export const vaAllows = (direction: 'BUY' | 'SELL', close: number, prev: ValueArea) => (direction === 'BUY' ? close > prev.vah : close < prev.val);

const cache = new Map<number, ValueArea | null>();

async function binance1m(startMs: number, endMs: number): Promise<Minute[]> {
  const out: Minute[] = [];
  let from = startMs;
  while (from < endMs) {
    const res = await fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=XAUUSDT&interval=1m&startTime=${from}&endTime=${endMs - 1}&limit=1500`, { signal: AbortSignal.timeout(10_000), cache: 'no-store' });
    if (!res.ok) throw new Error(`Binance 1m: HTTP ${res.status}`);
    const rows = (await res.json()) as unknown[][];
    if (!Array.isArray(rows) || !rows.length) break;
    for (const r of rows) out.push({ time: Math.floor(Number(r[0]) / 1000), high: Number(r[2]), low: Number(r[3]), close: Number(r[4]), volume: Number(r[5]) });
    const last = Number(rows[rows.length - 1][0]);
    if (rows.length < 1500 || last + 60_000 >= endMs) break;
    from = last + 60_000;
  }
  return out;
}

/**
 * Live check for the scanner: yesterday's value area (fetched once per day) and the Binance close of the M15 candle
 * that closed at `closeTime` (seconds). Null when Binance cannot be read.
 */
export async function liveValueArea(closeTime: number): Promise<{ prev: ValueArea; close: number } | null> {
  try {
    const day = previousTradingSession(closeTime);
    if (!cache.has(day)) {
      const start = (day * 86400 + VA.dayStartHour * 3600) * 1000;
      const minutes = await binance1m(start, start + 86_400_000);
      if (cache.size > 6) cache.delete(cache.keys().next().value as number);
      cache.set(day, valueArea(minutes, day));
    }
    const prev = cache.get(day);
    if (!prev) { cache.delete(day); return null; }
    const res = await fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=XAUUSDT&interval=15m&endTime=${closeTime * 1000 - 1}&limit=1`, { signal: AbortSignal.timeout(10_000), cache: 'no-store' });
    const rows = (await res.json()) as unknown[][];
    const row = Array.isArray(rows) ? rows.at(-1) : undefined;
    if (!row || Number(row[0]) / 1000 + 900 !== closeTime) return null;
    return { prev, close: Number(row[4]) };
  } catch {
    return null;
  }
}
