/**
 * Two stand-alone gold strategies that run beside the voting desk (owner's choice, 25 Nov 2026). They do not join the
 * strategy vote and are not sent to the AI panel: each is issued on its own rules, exactly as it was replayed.
 *
 *  SMC pullback (src/tests/smc.net.test.ts, "SC2 confirm, with big trend", TP 2R): M15 breaks structure, price returns
 *  to the origin candle of that leg, and M1 turns back (closes beyond its last fractal). Stop behind the zone.
 *  Order flow divergence (src/tests/ideas.net.test.ts, "Delta divergence", ADX>=25, London and New York, TP 20 / SL 10):
 *  price makes a 20-candle extreme while cumulative taker delta on the gold perpetual does not, and the candle closes back.
 *
 * Pure functions: candles in, a setup or null out.
 */
import type { OHLCVCandle } from '@/types/market';
import { adx } from './regime';

export const EXTRA = {
  smc: { id: 'extra-smc-pullback', name: 'SMC pullback' },
  delta: { id: 'extra-delta-divergence', name: 'Order flow divergence' },
} as const;
export const EXTRA_STRATEGY_IDS: string[] = [EXTRA.smc.id, EXTRA.delta.id];

export interface ExtraSetup {
  id: string;
  name: string;
  direction: 'BUY' | 'SELL';
  /** Close of the candle that completed the setup, in the price space of the candles given. */
  refPrice: number;
  /** One setup, one signal: the structure break (SMC) or the candle (order flow) it belongs to. */
  stamp: number;
  /** SMC: the stop price behind the zone. Order flow: fixed distances instead. */
  stop?: number;
  fixed?: { tp: number; sl: number };
  reason: string;
}

const M15 = 900;
const BUF = 0.5;

function atr14(b: readonly OHLCVCandle[]): number[] {
  const out = new Array<number>(b.length).fill(NaN);
  let a = 0;
  for (let i = 1; i < b.length; i++) {
    const tr = Math.max(b[i]!.high - b[i]!.low, Math.abs(b[i]!.high - b[i - 1]!.close), Math.abs(b[i]!.low - b[i - 1]!.close));
    a = i <= 14 ? a + tr / 14 : (a * 13 + tr) / 14;
    if (i >= 14) out[i] = a;
  }
  return out;
}
const pivotHigh = (b: readonly OHLCVCandle[], i: number, n: number) => { if (i < n || i + n >= b.length) return false; for (let j = i - n; j <= i + n; j++) if (j !== i && b[j]!.high >= b[i]!.high) return false; return true; };
const pivotLow = (b: readonly OHLCVCandle[], i: number, n: number) => { if (i < n || i + n >= b.length) return false; for (let j = i - n; j <= i + n; j++) if (j !== i && b[j]!.low <= b[i]!.low) return false; return true; };

interface Zone { dir: 1 | -1; t: number; expiry: number; lo: number; hi: number; extreme: number; big: number }

/** Structure on closed M15 candles: every close beyond the last swing leaves a zone at the origin candle of that leg. */
function breaks(b: readonly OHLCVCandle[], n: number, atr: number[], big?: number[]): { zones: Zone[]; trend: number[] } {
  const zones: Zone[] = [];
  const trend = new Array<number>(b.length).fill(0);
  let sh: { price: number; idx: number; broken: boolean } | null = null;
  let sl: { price: number; idx: number; broken: boolean } | null = null;
  let dir = 0;
  for (let j = n; j < b.length; j++) {
    const p = j - n;
    if (pivotHigh(b, p, n)) sh = { price: b[p]!.high, idx: p, broken: false };
    if (pivotLow(b, p, n)) sl = { price: b[p]!.low, idx: p, broken: false };
    const bar = b[j]!, t = bar.time + M15, a = atr[j]!;
    if (Number.isFinite(a)) {
      if (sh && !sh.broken && bar.close > sh.price) {
        sh.broken = true; dir = 1;
        let o = sh.idx; for (let k = sh.idx; k <= j; k++) if (b[k]!.low < b[o]!.low) o = k;
        zones.push({ dir: 1, t, expiry: t + 40 * M15, lo: b[o]!.low, hi: Math.min(b[o]!.high, b[o]!.low + a), extreme: bar.high, big: big?.[j] ?? 0 });
      }
      if (sl && !sl.broken && bar.close < sl.price) {
        sl.broken = true; dir = -1;
        let o = sl.idx; for (let k = sl.idx; k <= j; k++) if (b[k]!.high > b[o]!.high) o = k;
        zones.push({ dir: -1, t, expiry: t + 40 * M15, hi: b[o]!.high, lo: Math.max(b[o]!.low, b[o]!.high - a), extreme: bar.low, big: big?.[j] ?? 0 });
      }
    }
    trend[j] = dir;
  }
  return { zones, trend };
}

/**
 * SMC pullback. `m15` and `m1` are closed candles, oldest first, from the same feed. Returns a setup only when the
 * confirming M1 candle is one of the last two closed, so it fires once, when it happens.
 */
export function smcPullback(m15: readonly OHLCVCandle[], m1: readonly OHLCVCandle[]): ExtraSetup | null {
  if (m15.length < 60 || m1.length < 30) return null;
  const atr = atr14(m15);
  const big = breaks(m15, 12, atr).trend;
  const { zones } = breaks(m15, 3, atr, big);
  const at = (t: number) => { let lo = 0, hi = m1.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (m1[mid]!.time < t) lo = mid + 1; else hi = mid; } return lo; };
  const lastT = m1.at(-1)!.time;
  for (let z = zones.length - 1; z >= 0; z--) {
    const s = zones[z]!;
    // Only zones this M1 history covers from their first minute, still inside the window in which they can confirm.
    if (s.big !== s.dir || m1[0]!.time > s.t || s.expiry + 120 * 60 < lastT) continue;
    const k0 = at(s.t), end = Math.min(m1.length - 1, at(s.expiry));
    let touch = -1;
    for (let k = k0; k <= end; k++) { const x = m1[k]!; if (s.dir === 1 ? x.low <= s.hi : x.high >= s.lo) { touch = k; break; } }
    if (touch < 0 || touch === k0) continue;
    let ext = s.dir === 1 ? m1[touch]!.low : m1[touch]!.high, last: number | null = null;
    for (let k = touch; k <= Math.min(m1.length - 1, touch + 120); k++) {
      const x = m1[k]!;
      ext = s.dir === 1 ? Math.min(ext, x.low) : Math.max(ext, x.high);
      if (s.dir === 1 ? x.close < s.lo - BUF : x.close > s.hi + BUF) break; // zone failed
      if (k - 2 >= touch - 3 && k - 2 >= 2 && (s.dir === 1 ? pivotHigh(m1, k - 2, 2) : pivotLow(m1, k - 2, 2))) last = s.dir === 1 ? m1[k - 2]!.high : m1[k - 2]!.low;
      if (last != null && (s.dir === 1 ? x.close > last : x.close < last)) {
        if (k < m1.length - 2) break; // confirmed earlier: that moment has passed
        return { id: EXTRA.smc.id, name: EXTRA.smc.name, direction: s.dir === 1 ? 'BUY' : 'SELL', refPrice: x.close, stamp: s.t, stop: s.dir === 1 ? ext - BUF : ext + BUF,
          reason: `M15 broke structure ${s.dir === 1 ? 'up' : 'down'}, price returned to the ${s.dir === 1 ? 'demand' : 'supply'} zone ${s.lo.toFixed(2)}-${s.hi.toFixed(2)} and M1 turned back. Stop behind the zone, target twice the risk.` };
      }
    }
  }
  return null;
}

/** A closed M15 candle of the gold perpetual with its taker-buy volume. */
export interface FlowCandle extends OHLCVCandle { takerBuy: number }

/** Order flow divergence on the last closed candle of `flow` (closed candles, oldest first). */
export function deltaDivergence(flow: readonly FlowCandle[]): ExtraSetup | null {
  const i = flow.length - 1;
  if (i < 60) return null;
  const bar = flow[i]!;
  const hour = new Date(bar.time * 1000).getUTCHours();
  if (hour < 7 || hour >= 20) return null;
  const strength = adx(flow as readonly OHLCVCandle[] as OHLCVCandle[]);
  if (strength == null || strength < 25) return null;
  const cvd: number[] = [];
  for (let k = 0; k <= i; k++) cvd.push((k ? cvd[k - 1]! : 0) + (2 * flow[k]!.takerBuy - (flow[k]!.volume ?? 0)));
  let minLow = Infinity, maxHigh = -Infinity, minCvd = Infinity, maxCvd = -Infinity;
  for (let k = i - 20; k < i; k++) { minLow = Math.min(minLow, flow[k]!.low); maxHigh = Math.max(maxHigh, flow[k]!.high); minCvd = Math.min(minCvd, cvd[k]!); maxCvd = Math.max(maxCvd, cvd[k]!); }
  const buy = bar.low <= minLow && cvd[i]! > minCvd && bar.close > bar.open;
  const sell = bar.high >= maxHigh && cvd[i]! < maxCvd && bar.close < bar.open;
  if (!buy && !sell) return null;
  return { id: EXTRA.delta.id, name: EXTRA.delta.name, direction: buy ? 'BUY' : 'SELL', refPrice: bar.close, stamp: bar.time + M15, fixed: { tp: 20, sl: 10 },
    reason: buy ? 'Price made a new 20-candle low while cumulative taker delta did not: selling is being absorbed in a trend (ADX 25 or more).' : 'Price made a new 20-candle high while cumulative taker delta did not: buying is being absorbed in a trend (ADX 25 or more).' };
}

/** Closed M15 candles of the gold perpetual with taker-buy volume (public market data, no key). */
export async function fetchGoldFlow(limit = 120): Promise<FlowCandle[]> {
  const res = await fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=XAUUSDT&interval=15m&limit=${limit}`, { signal: AbortSignal.timeout(8000), cache: 'no-store' });
  if (!res.ok) throw new Error(`flow HTTP ${res.status}`);
  const rows = (await res.json()) as unknown[][];
  const now = Date.now();
  return rows.filter((r) => Number(r[6]) < now).map((r) => ({ time: Math.floor(Number(r[0]) / 1000), open: Number(r[1]), high: Number(r[2]), low: Number(r[3]), close: Number(r[4]), volume: Number(r[5]), takerBuy: Number(r[9]), isConfirmed: true }));
}
