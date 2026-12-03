import { describe, it } from 'vitest';

/**
 * Smart Money Concepts study for gold (owner's course notes, 24 Nov 2026), turned into fixed rules so it can be replayed.
 *   Structure on M15: swing = fractal pivot (N candles each side). Break of structure = M15 close beyond the last swing.
 *   Zone: the origin candle of the leg that broke structure (demand under a bullish break, supply over a bearish one).
 *   Sweep: an M15 candle that trades beyond a swing and closes back inside.
 *   SC1 (counter): after a sweep, M1 changes trend (close beyond the last M1 fractal); stop beyond the sweep.
 *   SC2 (pullback): after a break, price returns to the zone; enter on touch, or after M1 changes trend inside it.
 *   Stop covers the zone; target is a multiple of the risk or the swing the structure points at; optional break-even at 1R.
 * Exits are walked on M1 (stop first inside a minute), one position at a time, 0.30 cost a trade, 0.01 lot.
 * The course decides much by eye on a live chart; this is one mechanical reading of it, not the course itself.
 *
 * RUN_NET=1 npx vitest run -c vitest.net.config.ts src/tests/smc.net.test.ts
 */
interface Bar { t: number; o: number; h: number; l: number; c: number }

async function klines(interval: string, days: number): Promise<Bar[]> {
  const start = Date.now() - days * 86_400_000;
  const out: Bar[] = [];
  let end = Date.now();
  for (let guard = 0; guard < 400; guard++) {
    const res = await fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=XAUUSDT&interval=${interval}&limit=1500&endTime=${end}`);
    const rows = (await res.json()) as unknown[][];
    if (!Array.isArray(rows) || !rows.length) break;
    out.unshift(...rows.map((r) => ({ t: Math.floor(Number(r[0]) / 1000), o: Number(r[1]), h: Number(r[2]), l: Number(r[3]), c: Number(r[4]) })));
    end = Number(rows[0]![0]) - 1;
    if (end < start || rows.length < 1500) break;
  }
  return out.filter((b) => b.t * 1000 >= start);
}

function atr14(b: Bar[]): number[] {
  const out = new Array<number>(b.length).fill(NaN);
  let a = 0;
  for (let i = 1; i < b.length; i++) {
    const tr = Math.max(b[i]!.h - b[i]!.l, Math.abs(b[i]!.h - b[i - 1]!.c), Math.abs(b[i]!.l - b[i - 1]!.c));
    a = i <= 14 ? a + tr / 14 : (a * 13 + tr) / 14;
    if (i >= 14) out[i] = a;
  }
  return out;
}
const pivotHigh = (b: Bar[], i: number, n: number) => { if (i < n || i + n >= b.length) return false; for (let j = i - n; j <= i + n; j++) if (j !== i && b[j]!.h >= b[i]!.h) return false; return true; };
const pivotLow = (b: Bar[], i: number, n: number) => { if (i < n || i + n >= b.length) return false; for (let j = i - n; j <= i + n; j++) if (j !== i && b[j]!.l <= b[i]!.l) return false; return true; };

type Dir = 1 | -1;
interface Setup { kind: 'SC1' | 'SC2'; dir: Dir; t: number; expiry: number; zoneLo: number; zoneHi: number; extreme: number; target: number | null; big: number }
interface Swing { price: number; idx: number; broken: boolean; swept: boolean }

/** M15 structure pass: breaks create SC2 zones, sweeps create SC1 setups. Also returns the trend after each candle. */
function structure(b: Bar[], n: number, atr: number[], big?: number[]) {
  const setups: Setup[] = [];
  const trend = new Array<number>(b.length).fill(0);
  let sh: Swing | null = null, sl: Swing | null = null, dir = 0;
  for (let j = n; j < b.length; j++) {
    const p = j - n;
    if (pivotHigh(b, p, n)) sh = { price: b[p]!.h, idx: p, broken: false, swept: false };
    if (pivotLow(b, p, n)) sl = { price: b[p]!.l, idx: p, broken: false, swept: false };
    const bar = b[j]!, t = bar.t + 900, a = atr[j]!;
    if (Number.isFinite(a)) {
      if (sh && !sh.broken && bar.c > sh.price) {
        sh.broken = true; dir = 1;
        let o = sh.idx; for (let k = sh.idx; k <= j; k++) if (b[k]!.l < b[o]!.l) o = k;
        setups.push({ kind: 'SC2', dir: 1, t, expiry: t + 40 * 900, zoneLo: b[o]!.l, zoneHi: Math.min(b[o]!.h, b[o]!.l + a), extreme: bar.h, target: null, big: big?.[j] ?? 0 });
      } else if (sh && !sh.broken && !sh.swept && bar.h > sh.price && bar.c < sh.price) {
        sh.swept = true;
        setups.push({ kind: 'SC1', dir: -1, t, expiry: t + 60 * 60, zoneLo: sh.price, zoneHi: bar.h, extreme: bar.h, target: sl ? sl.price : null, big: big?.[j] ?? 0 });
      }
      if (sl && !sl.broken && bar.c < sl.price) {
        sl.broken = true; dir = -1;
        let o = sl.idx; for (let k = sl.idx; k <= j; k++) if (b[k]!.h > b[o]!.h) o = k;
        setups.push({ kind: 'SC2', dir: -1, t, expiry: t + 40 * 900, zoneHi: b[o]!.h, zoneLo: Math.max(b[o]!.l, b[o]!.h - a), extreme: bar.l, target: null, big: big?.[j] ?? 0 });
      } else if (sl && !sl.broken && !sl.swept && bar.l < sl.price && bar.c > sl.price) {
        sl.swept = true;
        setups.push({ kind: 'SC1', dir: 1, t, expiry: t + 60 * 60, zoneLo: bar.l, zoneHi: sl.price, extreme: bar.l, target: sh ? sh.price : null, big: big?.[j] ?? 0 });
      }
    }
    trend[j] = dir;
  }
  return { setups, trend };
}

interface Entry { idx: number; dir: Dir; entry: number; stop: number; target: number | null; t: number }

describe.runIf(process.env.RUN_NET === '1')('smart money concepts study', () => {
  it('replays SC1 and SC2 on gold', async () => {
    const DAYS = Number(process.env.SMC_DAYS ?? 120);
    const m1 = await klines('1m', DAYS);
    const m15 = await klines('15m', DAYS + 6);
    const firstT = m1[0]!.t, lastT = m1.at(-1)!.t, days = (lastT - firstT) / 86_400;
    const third = (t: number) => Math.min(2, Math.floor(((t - firstT) / (lastT - firstT)) * 3));
    const at = (t: number) => { let lo = 0, hi = m1.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (m1[mid]!.t < t) lo = mid + 1; else hi = mid; } return lo; };
    const fh = m1.map((_, i) => pivotHigh(m1, i, 2)), fl = m1.map((_, i) => pivotLow(m1, i, 2));
    const atr = atr14(m15);
    const big = structure(m15, 12, atr).trend;
    const BUF = 0.5, COST = 0.3;
    console.log(`\n=== SMC study: ${days.toFixed(0)} days, ${m1.length} M1 and ${m15.length} M15 candles ===`);

    /** Where a setup becomes a trade, or null. */
    const enter = (s: Setup, mode: 'SC1' | 'SC2 touch' | 'SC2 confirm'): Entry | null => {
      const k0 = at(s.t);
      if (k0 >= m1.length - 5) return null;
      const end = Math.min(m1.length - 2, at(s.expiry));
      if (mode === 'SC1') {
        let ext = s.extreme, last: number | null = null;
        for (let q = Math.max(2, k0 - 20); q < k0 - 2; q++) if (s.dir === -1 ? fl[q] : fh[q]) last = s.dir === -1 ? m1[q]!.l : m1[q]!.h;
        for (let k = k0; k <= end; k++) {
          const b = m1[k]!;
          ext = s.dir === -1 ? Math.max(ext, b.h) : Math.min(ext, b.l);
          if (k - 2 >= k0 - 20 && (s.dir === -1 ? fl[k - 2] : fh[k - 2])) last = s.dir === -1 ? m1[k - 2]!.l : m1[k - 2]!.h;
          if (last != null && (s.dir === -1 ? b.c < last : b.c > last)) return { idx: k + 1, dir: s.dir, entry: b.c, stop: s.dir === -1 ? ext + BUF : ext - BUF, target: s.target, t: b.t + 60 };
        }
        return null;
      }
      // SC2: wait for the return to the zone; the swing made meanwhile is the target.
      let swing = s.extreme, touch = -1;
      for (let k = k0; k <= end; k++) {
        const b = m1[k]!;
        if (s.dir === 1 ? b.l <= s.zoneHi : b.h >= s.zoneLo) { touch = k; break; }
        swing = s.dir === 1 ? Math.max(swing, b.h) : Math.min(swing, b.l);
      }
      if (touch < 0 || touch === k0) return null;
      if (mode === 'SC2 touch') return { idx: touch, dir: s.dir, entry: s.dir === 1 ? s.zoneHi : s.zoneLo, stop: s.dir === 1 ? s.zoneLo - BUF : s.zoneHi + BUF, target: swing, t: m1[touch]!.t };
      let ext = s.dir === 1 ? m1[touch]!.l : m1[touch]!.h, last: number | null = null;
      for (let k = touch; k <= Math.min(m1.length - 2, touch + 120); k++) {
        const b = m1[k]!;
        ext = s.dir === 1 ? Math.min(ext, b.l) : Math.max(ext, b.h);
        if (s.dir === 1 ? b.c < s.zoneLo - BUF : b.c > s.zoneHi + BUF) return null; // zone failed
        if (k - 2 >= touch - 3 && (s.dir === 1 ? fh[k - 2] : fl[k - 2])) last = s.dir === 1 ? m1[k - 2]!.h : m1[k - 2]!.l;
        if (last != null && (s.dir === 1 ? b.c > last : b.c < last)) return { idx: k + 1, dir: s.dir, entry: b.c, stop: s.dir === 1 ? ext - BUF : ext + BUF, target: swing, t: b.t + 60 };
      }
      return null;
    };

    const results: Array<{ line: string; parts: number[]; n: number; perDay: number; avgR: number; log: Array<{ t: number; end: number; net: number }> }> = [];
    for (const N of [3, 5]) {
      const { setups } = structure(m15, N, atr, big);
      for (const mode of ['SC1', 'SC2 touch', 'SC2 confirm'] as const) {
        const entries = setups.filter((s) => s.kind === (mode === 'SC1' ? 'SC1' : 'SC2') && s.t >= firstT).map((s) => ({ s, e: enter(s, mode) })).filter((x): x is { s: Setup; e: Entry } => x.e != null).sort((a, b) => a.e.idx - b.e.idx);
        for (const trendMode of ['any', 'with big trend'] as const) for (const sess of ['all hours', 'London+NY'] as const)
          for (const tpMode of [2, 3, 5, 'swing'] as const) for (const be of [false, true]) {
            const parts = [0, 0, 0];
            let n = 0, w = 0, sumR = 0, busy = -1, eq = 0, peak = 0, dd = 0, run = 0, worst = 0;
            const log: Array<{ t: number; end: number; net: number }> = [];
            for (const { s, e } of entries) {
              if (e.idx <= busy || e.idx >= m1.length) continue;
              if (trendMode === 'with big trend' && s.big !== e.dir) continue;
              if (sess === 'London+NY') { const h = new Date(e.t * 1000).getUTCHours(); if (h < 7 || h >= 20) continue; }
              const risk = Math.abs(e.entry - e.stop);
              if (risk < 1.5 || risk > 12) continue;
              let tp: number;
              if (tpMode === 'swing') { if (e.target == null || (e.target - e.entry) * e.dir < 1.5 * risk) continue; tp = e.target; } else tp = e.entry + e.dir * tpMode * risk;
              let stop = e.stop, pnl: number | null = null, k = e.idx;
              for (; k < Math.min(m1.length, e.idx + 480); k++) {
                const b = m1[k]!;
                if (e.dir === 1 ? b.l <= stop : b.h >= stop) { pnl = (stop - e.entry) * e.dir; break; }
                if (e.dir === 1 ? b.h >= tp : b.l <= tp) { pnl = (tp - e.entry) * e.dir; break; }
                if (be && (e.dir === 1 ? b.h - e.entry : e.entry - b.l) >= risk) stop = e.entry;
              }
              if (pnl == null) { k = Math.min(m1.length - 1, e.idx + 479); pnl = (m1[k]!.c - e.entry) * e.dir; }
              busy = k;
              const net = pnl - COST;
              n++; parts[third(e.t)]! += net; sumR += net / risk; log.push({ t: e.t, end: m1[k]!.t + 60, net });
              if (net > 0) { w++; run = 0; } else { run++; worst = Math.max(worst, run); }
              eq += net; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq);
            }
            if (!n) continue;
            const money = parts[0]! + parts[1]! + parts[2]!;
            results.push({ n, parts, perDay: money / days, avgR: sumR / n, log,
              line: `N${N} ${mode.padEnd(11)} ${trendMode.padEnd(14)} ${sess.padEnd(9)} TP ${String(tpMode).padEnd(5)} BE ${be ? 'yes' : 'no '} | n ${String(n).padStart(4)} (${(n / days).toFixed(1)}/day) win ${String(Math.round((w / n) * 100)).padStart(2)}% avg ${(sumR / n).toFixed(2)}R $/day ${(money / days).toFixed(2).padStart(6)} | thirds $${parts.map((x) => x.toFixed(0)).join(' / ')} | maxDD $${dd.toFixed(0)} lossRun ${worst}` });
          }
      }
    }
    // Trades of chosen variants, for combining with the trend rule (see BT_DUMP in backtest.net.test.ts).
    if (process.env.SMC_DUMP) {
      const want: Record<string, string> = { sc2_trend: 'N3 SC2 confirm with big trend all hours TP 2     BE no', sc2_any: 'N3 SC2 confirm any            all hours TP 2     BE no', sc1: 'N5 SC1         with big trend all hours TP 5     BE no' };
      const out: Record<string, unknown> = {};
      for (const [key, prefix] of Object.entries(want)) out[key] = results.find((r) => r.line.startsWith(prefix))?.log ?? null;
      (await import('node:fs')).writeFileSync(process.env.SMC_DUMP, JSON.stringify(out));
    }
    const robust = results.filter((r) => r.n >= 60 && r.parts.every((x) => x > 0)).sort((a, b) => b.perDay - a.perDay);
    console.log(`--- ${results.length} variants; ${results.filter((r) => r.perDay > 0).length} profitable overall; ${robust.length} profitable in every third with 60+ trades ---`);
    console.log('--- best 20 that hold in every third ---');
    for (const r of robust.slice(0, 20)) console.log(r.line);
    console.log('--- best 4 of each entry type by $/day, robust or not ---');
    for (const mode of ['SC1', 'SC2 touch', 'SC2 confirm']) for (const r of results.filter((x) => x.line.slice(3, 14).trim() === mode && x.n >= 60).sort((a, b) => b.perDay - a.perDay).slice(0, 4)) console.log(r.line);
    console.log('--- plain reading (N5, any trend, all hours, no break-even) ---');
    for (const r of results.filter((x) => x.line.startsWith('N5') && x.line.includes(' any ') && x.line.includes('all hours') && x.line.includes('BE no'))) console.log(r.line);
  }, 1_800_000);
});
