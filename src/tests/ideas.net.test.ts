import { describe, it } from 'vitest';

/**
 * New strategy ideas for gold on M15 (owner's request, 25 Nov 2026), none of which needs H1. They use what the venue
 * gives for free: volume, taker buys (order flow), session times and yesterday's range.
 *   VWAP pullback / VWAP band fade · volatility squeeze breakout · previous-day high/low break and sweep
 *   Asian range breakout · volume climax reversal · delta (CVD) divergence · narrow-range (NR7) breakout
 * Signals at the M15 close, exits walked on M1 (stop first inside a minute), one position at a time per rule,
 * closed at market after 4 hours, 0.30 cost a trade, 0.01 lot. A rule counts only if every third of the period is
 * profitable and it traded at least 80 times.
 *
 * RUN_NET=1 npx vitest run -c vitest.net.config.ts src/tests/ideas.net.test.ts
 */
interface Bar { t: number; o: number; h: number; l: number; c: number; v: number; tb: number }

async function klines(interval: string, days: number): Promise<Bar[]> {
  const start = Date.now() - days * 86_400_000;
  const out: Bar[] = [];
  let end = Date.now();
  for (let guard = 0; guard < 400; guard++) {
    const res = await fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=XAUUSDT&interval=${interval}&limit=1500&endTime=${end}`);
    const rows = (await res.json()) as unknown[][];
    if (!Array.isArray(rows) || !rows.length) break;
    out.unshift(...rows.map((r) => ({ t: Math.floor(Number(r[0]) / 1000), o: Number(r[1]), h: Number(r[2]), l: Number(r[3]), c: Number(r[4]), v: Number(r[5]), tb: Number(r[9]) })));
    end = Number(rows[0]![0]) - 1;
    if (end < start || rows.length < 1500) break;
  }
  return out.filter((b) => b.t * 1000 >= start);
}

function adxAtr(b: Bar[], n = 14) {
  const adx = new Array<number>(b.length).fill(NaN), atr = new Array<number>(b.length).fill(NaN);
  let tr = 0, p = 0, m = 0, a = 0, cnt = 0;
  for (let i = 1; i < b.length; i++) {
    const up = b[i]!.h - b[i - 1]!.h, dn = b[i - 1]!.l - b[i]!.l;
    const t = Math.max(b[i]!.h - b[i]!.l, Math.abs(b[i]!.h - b[i - 1]!.c), Math.abs(b[i]!.l - b[i - 1]!.c));
    const pp = up > dn && up > 0 ? up : 0, mm = dn > up && dn > 0 ? dn : 0;
    if (i <= n) { tr += t; p += pp; m += mm; if (i < n) continue; } else { tr = tr - tr / n + t; p = p - p / n + pp; m = m - m / n + mm; }
    atr[i] = tr / n;
    const pdi = (100 * p) / tr, mdi = (100 * m) / tr, dx = pdi + mdi ? (100 * Math.abs(pdi - mdi)) / (pdi + mdi) : 0;
    cnt++;
    if (cnt < n) { a += dx; continue; }
    a = cnt === n ? (a + dx) / n : (a * (n - 1) + dx) / n;
    adx[i] = a;
  }
  return { adx, atr };
}

type Rule = (i: number) => 1 | -1 | 0;

describe.runIf(process.env.RUN_NET === '1')('new gold strategy ideas', () => {
  it('replays eight idea families', async () => {
    const DAYS = Number(process.env.ID_DAYS ?? 120);
    const m1 = await klines('1m', DAYS);
    const b = await klines('15m', DAYS + 5);
    const firstT = m1[0]!.t, lastT = m1.at(-1)!.t, days = (lastT - firstT) / 86_400;
    const third = (t: number) => Math.min(2, Math.floor(((t - firstT) / (lastT - firstT)) * 3));
    const at = (t: number) => { let lo = 0, hi = m1.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (m1[mid]!.t < t) lo = mid + 1; else hi = mid; } return lo; };
    const N = b.length, c = b.map((x) => x.c);
    const { adx, atr } = adxAtr(b);
    const day = b.map((x) => Math.floor(x.t / 86_400)), hour = b.map((x) => new Date(x.t * 1000).getUTCHours());

    // Session VWAP (resets at 00:00 UTC) with its volume-weighted deviation.
    const vwap = new Array<number>(N).fill(NaN), vsd = new Array<number>(N).fill(NaN);
    { let pv = 0, v = 0, p2v = 0; for (let i = 0; i < N; i++) { if (i === 0 || day[i] !== day[i - 1]) { pv = 0; v = 0; p2v = 0; } const tp = (b[i]!.h + b[i]!.l + b[i]!.c) / 3; pv += tp * b[i]!.v; v += b[i]!.v; p2v += tp * tp * b[i]!.v; if (v > 0) { vwap[i] = pv / v; vsd[i] = Math.sqrt(Math.max(0, p2v / v - (pv / v) ** 2)); } } }
    // Bollinger(20, 2) and its width.
    const mid = new Array<number>(N).fill(NaN), up = new Array<number>(N).fill(NaN), lo = new Array<number>(N).fill(NaN), width = new Array<number>(N).fill(NaN);
    for (let i = 19; i < N; i++) { let s = 0; for (let j = i - 19; j <= i; j++) s += c[j]!; const m = s / 20; let q = 0; for (let j = i - 19; j <= i; j++) q += (c[j]! - m) ** 2; const sd = Math.sqrt(q / 20); mid[i] = m; up[i] = m + 2 * sd; lo[i] = m - 2 * sd; width[i] = 4 * sd; }
    // Yesterday's high and low, and today's Asian range (00:00 to 07:00 UTC).
    const pdh = new Array<number>(N).fill(NaN), pdl = new Array<number>(N).fill(NaN), asH = new Array<number>(N).fill(NaN), asL = new Array<number>(N).fill(NaN);
    { let ph = NaN, pl = NaN, dh = -Infinity, dl = Infinity, ah = -Infinity, al = Infinity; for (let i = 0; i < N; i++) { if (i > 0 && day[i] !== day[i - 1]) { ph = dh; pl = dl; dh = -Infinity; dl = Infinity; ah = -Infinity; al = Infinity; } pdh[i] = ph; pdl[i] = pl; if (hour[i]! < 7) { ah = Math.max(ah, b[i]!.h); al = Math.min(al, b[i]!.l); } else if (ah > al) { asH[i] = ah; asL[i] = al; } dh = Math.max(dh, b[i]!.h); dl = Math.min(dl, b[i]!.l); } }
    // Order flow: cumulative taker delta, average volume.
    const cvd = new Array<number>(N).fill(0), v20 = new Array<number>(N).fill(NaN);
    for (let i = 0; i < N; i++) { cvd[i] = (i ? cvd[i - 1]! : 0) + (2 * b[i]!.tb - b[i]!.v); if (i >= 20) { let s = 0; for (let j = i - 20; j < i; j++) s += b[j]!.v; v20[i] = s / 20; } }
    const minOf = (arr: number[], from: number, to: number) => { let m = Infinity; for (let j = from; j < to; j++) if (arr[j]! < m) m = arr[j]!; return m; };
    const maxOf = (arr: number[], from: number, to: number) => { let m = -Infinity; for (let j = from; j < to; j++) if (arr[j]! > m) m = arr[j]!; return m; };
    const lows = b.map((x) => x.l), highs = b.map((x) => x.h), range = b.map((x) => x.h - x.l);
    const once = new Map<string, true>();
    const firstToday = (key: string, i: number) => { const k = `${key}:${day[i]}`; if (once.has(k)) return false; once.set(k, true); return true; };

    const rules: Array<[string, Rule]> = [
      ['VWAP pullback (with side)', (i) => (c[i - 1]! > vwap[i - 1]! && b[i]!.l <= vwap[i]! && c[i]! > vwap[i]! && c[i]! > b[i]!.o ? 1 : c[i - 1]! < vwap[i - 1]! && b[i]!.h >= vwap[i]! && c[i]! < vwap[i]! && c[i]! < b[i]!.o ? -1 : 0)],
      ['VWAP 2-sigma fade', (i) => (hour[i]! >= 3 && c[i]! < vwap[i]! - 2 * vsd[i]! && c[i]! > b[i]!.o ? 1 : hour[i]! >= 3 && c[i]! > vwap[i]! + 2 * vsd[i]! && c[i]! < b[i]!.o ? -1 : 0)],
      ['Squeeze breakout', (i) => { if (i < 120) return 0; let rank = 0; for (let j = i - 100; j < i; j++) if (width[j]! < width[i - 1]!) rank++; return rank > 20 ? 0 : c[i]! > up[i - 1]! ? 1 : c[i]! < lo[i - 1]! ? -1 : 0; }],
      ['Prev-day high/low break', (i) => (c[i]! > pdh[i]! && c[i - 1]! <= pdh[i]! ? 1 : c[i]! < pdl[i]! && c[i - 1]! >= pdl[i]! ? -1 : 0)],
      ['Prev-day high/low sweep', (i) => (b[i]!.l < pdl[i]! && c[i]! > pdl[i]! ? 1 : b[i]!.h > pdh[i]! && c[i]! < pdh[i]! ? -1 : 0)],
      ['Asian range breakout', (i) => (hour[i]! >= 7 && hour[i]! < 16 && c[i]! > asH[i]! && firstToday('asU', i) ? 1 : hour[i]! >= 7 && hour[i]! < 16 && c[i]! < asL[i]! && firstToday('asD', i) ? -1 : 0)],
      ['Asian range sweep', (i) => (hour[i]! >= 7 && hour[i]! < 16 && b[i]!.l < asL[i]! && c[i]! > asL[i]! ? 1 : hour[i]! >= 7 && hour[i]! < 16 && b[i]!.h > asH[i]! && c[i]! < asH[i]! ? -1 : 0)],
      ['Volume climax reversal', (i) => { const r = range[i]!; if (!(b[i]!.v >= 3 * v20[i]!) || r <= 0) return 0; const lowWick = Math.min(b[i]!.o, c[i]!) - b[i]!.l, upWick = b[i]!.h - Math.max(b[i]!.o, c[i]!); return lowWick >= 0.5 * r ? 1 : upWick >= 0.5 * r ? -1 : 0; }],
      ['Volume surge follow', (i) => (b[i]!.v >= 3 * v20[i]! && Math.abs(c[i]! - b[i]!.o) >= 0.6 * range[i]! ? (c[i]! > b[i]!.o ? 1 : -1) : 0)],
      ['Delta divergence', (i) => (i < 25 ? 0 : b[i]!.l <= minOf(lows, i - 20, i) && cvd[i]! > minOf(cvd, i - 20, i) && c[i]! > b[i]!.o ? 1 : b[i]!.h >= maxOf(highs, i - 20, i) && cvd[i]! < maxOf(cvd, i - 20, i) && c[i]! < b[i]!.o ? -1 : 0)],
      ['NR7 breakout', (i) => (i < 9 || range[i - 1]! > minOf(range, i - 7, i - 1) ? 0 : c[i]! > b[i - 1]!.h ? 1 : c[i]! < b[i - 1]!.l ? -1 : 0)],
    ];
    const gates: Array<[string, (i: number) => boolean]> = [['any ADX', () => true], ['ADX>=25', (i) => adx[i]! >= 25], ['ADX<20', (i) => adx[i]! < 20]];
    const sessions: Array<[string, (i: number) => boolean]> = [['all hours', () => true], ['London+NY', (i) => hour[i]! >= 7 && hour[i]! < 20]];
    const levels: Array<[string, (i: number) => [number, number]]> = [
      ['TP 12 SL 7', () => [12, 7]], ['TP 10 SL 5', () => [10, 5]], ['TP 15 SL 7', () => [15, 7]], ['TP 7 SL 7', () => [7, 7]], ['TP 20 SL 10', () => [20, 10]], ['TP 7 SL 10.5', () => [7, 10.5]],
      ['TP 2 ATR SL 1 ATR', (i) => [2 * atr[i]!, atr[i]!]], ['TP 1.5 ATR SL 1 ATR', (i) => [1.5 * atr[i]!, atr[i]!]],
    ];
    const COST = 0.3, MAX_HOLD = 240;
    console.log(`\n=== ideas study: ${days.toFixed(0)} days, ${N} M15 candles, exits on ${m1.length} M1 candles ===`);
    const results: Array<{ line: string; perDay: number; parts: number[]; n: number; rule: string }> = [];
    for (const [rName, rule] of rules) for (const [gName, gate] of gates) for (const [sName, sess] of sessions) {
      once.clear();
      const sig: Array<{ i: number; dir: 1 | -1; start: number }> = [];
      for (let i = 130; i < N - 1; i++) {
        const t = b[i]!.t + 900;
        if (t < firstT || !Number.isFinite(adx[i]!) || !gate(i) || !sess(i)) continue;
        const dir = rule(i);
        if (dir) sig.push({ i, dir, start: at(t) });
      }
      if (sig.length < 30) continue;
      for (const [lName, level] of levels) {
        const parts = [0, 0, 0];
        let n = 0, w = 0, busy = -1, eq = 0, peak = 0, dd = 0, run = 0, worst = 0;
        for (const s of sig) {
          if (s.start <= busy || s.start >= m1.length) continue;
          const [tp, sl] = level(s.i), entry = c[s.i]!;
          if (!(tp > 0 && sl >= 1.5 && sl <= 20)) continue;
          let pnl: number | null = null, k = s.start;
          for (; k < Math.min(m1.length, s.start + MAX_HOLD); k++) {
            const x = m1[k]!;
            if (s.dir === 1 ? x.l <= entry - sl : x.h >= entry + sl) { pnl = -sl; break; }
            if (s.dir === 1 ? x.h >= entry + tp : x.l <= entry - tp) { pnl = tp; break; }
          }
          if (pnl == null) { k = Math.min(m1.length - 1, s.start + MAX_HOLD - 1); pnl = s.dir * (m1[k]!.c - entry); }
          busy = k;
          const net = pnl - COST;
          n++; parts[third(b[s.i]!.t)]! += net;
          if (net > 0) { w++; run = 0; } else { run++; worst = Math.max(worst, run); }
          eq += net; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq);
        }
        if (!n) continue;
        const money = parts[0]! + parts[1]! + parts[2]!;
        results.push({ rule: rName, n, parts, perDay: money / days,
          line: `${rName.padEnd(26)} ${gName.padEnd(8)} ${sName.padEnd(9)} ${lName.padEnd(19)} | n ${String(n).padStart(4)} (${(n / days).toFixed(1)}/day) win ${String(Math.round((w / n) * 100)).padStart(2)}% $/day ${(money / days).toFixed(2).padStart(6)} | thirds ${parts.map((x) => x.toFixed(0)).join(' / ').padStart(16)} | maxDD $${dd.toFixed(0)} lossRun ${worst}` });
      }
    }
    const robust = results.filter((r) => r.n >= 80 && r.parts.every((x) => x > 0)).sort((a, x) => x.perDay - a.perDay);
    console.log(`--- ${results.length} variants; ${results.filter((r) => r.perDay > 0).length} profitable overall; ${robust.length} profitable in every third with 80+ trades ---`);
    console.log('--- best 25 that hold in every third ---');
    for (const r of robust.slice(0, 25)) console.log(r.line);
    console.log('--- each idea at its plain setting (any ADX, all hours, TP 12 / SL 7) ---');
    for (const r of results.filter((x) => x.line.includes(' any ADX ') && x.line.includes('all hours') && x.line.includes('TP 12 SL 7'))) console.log(r.line);
    console.log('--- how many variants of each idea hold in every third ---');
    for (const [rName] of rules) console.log(`${rName.padEnd(26)} ${robust.filter((r) => r.rule === rName).length} of ${results.filter((r) => r.rule === rName).length}`);
  }, 1_800_000);
});
