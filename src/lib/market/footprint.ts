/**
 * Volume footprint: where inside each candle the volume traded, split into buying and selling.
 *
 * Built the way TradingView builds its footprint: from the candles of a lower timeframe. A lower candle
 * that closed up counts as buying, one that closed down as selling, and its volume is spread over the
 * price rows between its low and its high. It is an estimate from candles, not a tape of single trades.
 */
import type { OHLCVCandle, Timeframe } from '@/types/market';

/** The lower timeframe each chart timeframe is built from. M1 has nothing below it. */
export const FOOTPRINT_LOWER: Partial<Record<Timeframe, Timeframe>> = { M5: 'M1', M15: 'M1', M30: 'M5', H1: 'M5', H4: 'M15', D1: 'H1' };

/** [row bottom price, buy volume, sell volume] */
export type FootprintRow = [number, number, number];

export interface FootprintBar {
  /** Open time of the chart candle, UTC seconds. */
  time: number;
  /** Highest price first. */
  rows: FootprintRow[];
  buy: number;
  sell: number;
  delta: number;
  total: number;
  /** Bottom price of the row with the most volume. */
  poc: number | null;
}

const EPS = 1e-9;
const MAX_ROWS_PER_CANDLE = 400;
const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** Round a raw size to 1, 2 or 5 times a power of ten. */
export function niceStep(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 0.01;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  const m = f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10;
  return Number((m * pow).toPrecision(12));
}

/** A row size that gives a typical candle about `target` rows. */
export function rowSizeFor(candles: readonly OHLCVCandle[], target = 12, minStep = 0.01): number {
  const ranges = candles.map((c) => c.high - c.low).filter((r) => r > 0).sort((a, b) => a - b);
  if (!ranges.length) return minStep;
  const median = ranges[Math.floor(ranges.length / 2)]!;
  return Math.max(minStep, niceStep(median / target));
}

const decimalsOf = (step: number) => Math.max(0, Math.min(8, Math.ceil(-Math.log10(step) - EPS)));

export function buildFootprint(input: {
  /** Lower-timeframe candles, oldest first. */
  lower: readonly OHLCVCandle[];
  /** Open times of the chart candles, oldest first. */
  parentTimes: readonly number[];
  parentSeconds: number;
  rowSize: number;
}): FootprintBar[] {
  const { lower, parentTimes, parentSeconds } = input;
  const step = input.rowSize > 0 ? input.rowSize : 0.01;
  const decimals = decimalsOf(step);
  const buckets = new Map<number, Map<number, [number, number]>>();
  let p = 0;
  let side: 'buy' | 'sell' = 'buy';
  let prevClose: number | null = null;

  for (const c of lower) {
    // Up candle is buying, down candle is selling; a flat one follows the last close, then the last side.
    if (c.close > c.open) side = 'buy';
    else if (c.close < c.open) side = 'sell';
    else if (prevClose !== null && c.close > prevClose) side = 'buy';
    else if (prevClose !== null && c.close < prevClose) side = 'sell';
    prevClose = c.close;

    const volume = c.volume ?? 0;
    if (!(volume > 0) || !Number.isFinite(c.high) || !Number.isFinite(c.low)) continue;
    while (p + 1 < parentTimes.length && parentTimes[p + 1]! <= c.time) p++;
    const parent = parentTimes[p];
    if (parent === undefined || c.time < parent || c.time >= parent + parentSeconds) continue;

    let rows = buckets.get(parent);
    if (!rows) { rows = new Map(); buckets.set(parent, rows); }
    const add = (index: number, amount: number) => {
      const cell = rows!.get(index) ?? [0, 0];
      cell[side === 'buy' ? 0 : 1] += amount;
      rows!.set(index, cell);
    };

    const lo = Math.floor(c.low / step + EPS);
    const hi = Math.floor(c.high / step + EPS);
    const span = c.high - c.low;
    if (span <= 0 || hi === lo || hi - lo > MAX_ROWS_PER_CANDLE) { add(Math.floor(c.close / step + EPS), volume); continue; }
    for (let i = lo; i <= hi; i++) {
      const overlap = Math.min(c.high, (i + 1) * step) - Math.max(c.low, i * step);
      if (overlap > 0) add(i, (volume * overlap) / span);
    }
  }

  const out: FootprintBar[] = [];
  for (const time of [...buckets.keys()].sort((a, b) => a - b)) {
    const cells = buckets.get(time)!;
    let buy = 0, sell = 0, best = -1, poc: number | null = null;
    const rows: FootprintRow[] = [...cells.entries()].sort((a, b) => b[0] - a[0]).map(([index, [b, s]]) => {
      const price = Number((index * step).toFixed(decimals));
      buy += b; sell += s;
      if (b + s > best) { best = b + s; poc = price; }
      return [price, round3(b), round3(s)];
    });
    if (buy + sell <= 0) continue;
    out.push({ time, rows, buy: round3(buy), sell: round3(sell), delta: round3(buy - sell), total: round3(buy + sell), poc });
  }
  return out;
}
