import { describe, it } from 'vitest';

/**
 * Sideways scalping study for gold (owner's request, 24 Nov 2026): small targets of $2-3 at 0.01 lot
 * while the market is not trending. Signals on M5 or M15 closes; exits are walked on M1 candles so a
 * $2 target and a $3 stop inside one M5 candle are ordered correctly. A minute that touches both counts
 * as a loss. One position at a time, closed at market after MAX_HOLD minutes. Spread is charged per trade.
 *
 * RUN_NET=1 npx vitest run -c vitest.net.config.ts src/tests/sideways.net.test.ts
 */
interface Bar { t: number; o: number; h: number; l: number; c: number }

async function klines(interval: string, days: number): Promise<Bar[]> {
  const end0 = Date.now();
  const start = end0 - days * 86_400_000;
  const out: Bar[] = [];
  let end = end0;
  for (let guard = 0; guard < 200; guard++) {
    const res = await fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=XAUUSDT&interval=${interval}&limit=1500&endTime=${end}`);
    const rows = (await res.json()) as unknown[][];
    if (!Array.isArray(rows) || !rows.length) break;
    out.unshift(...rows.map((r) => ({ t: Math.floor(Number(r[0]) / 1000), o: +r[1]!, h: +r[2]!, l: +r[3]!, c: +r[4]! })));
    end = Number(rows[0]![0]) - 1;
    if (end < start) break;
  }
  return out.filter((b) => b.t * 1000 >= start);
}

// --- indicators, each value uses only bars up to its index ---
function rsi(c: number[], n: number): number[] {
  const out = new Array(c.length).fill(NaN);
  let g = 0, l = 0;
  for (let i = 1; i < c.length; i++) {
    const d = c[i]! - c[i - 1]!;
    const up = Math.max(d, 0), dn = Math.max(-d, 0);
    if (i <= n) { g += up; l += dn; if (i === n) { g /= n; l /= n; out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); } continue; }
    g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n;
    out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return out;
}
function bollinger(c: number[], n = 20, k = 2) {
  const mid = new Array(c.length).fill(NaN), up = [...mid], lo = [...mid];
  for (let i = n - 1; i < c.length; i++) {
    let s = 0; for (let j = i - n + 1; j <= i; j++) s += c[j]!;
    const m = s / n; let v = 0; for (let j = i - n + 1; j <= i; j++) v += (c[j]! - m) ** 2;
    const sd = Math.sqrt(v / n); mid[i] = m; up[i] = m + k * sd; lo[i] = m - k * sd;
  }
  return { mid, up, lo };
}
function adxAtr(b: Bar[], n = 14) {
  const adx = new Array(b.length).fill(NaN), atr = [...adx];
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
function stoch(b: Bar[], n = 14, s = 3) {
  const raw = new Array(b.length).fill(NaN);
  for (let i = n - 1; i < b.length; i++) {
    let hh = -Infinity, ll = Infinity; for (let j = i - n + 1; j <= i; j++) { hh = Math.max(hh, b[j]!.h); ll = Math.min(ll, b[j]!.l); }
    raw[i] = hh > ll ? (100 * (b[i]!.c - ll)) / (hh - ll) : 50;
  }
  const k = new Array(b.length).fill(NaN);
  for (let i = n - 1 + s - 1; i < b.length; i++) { let x = 0; for (let j = i - s + 1; j <= i; j++) x += raw[j]!; k[i] = x / s; }
  return k;
}

type Dir = 1 | -1;
type Rule = (i: number) => Dir | 0;

describe.runIf(process.env.RUN_NET === '1')('sideways scalping study', () => {
  it('replays small-target mean reversion on gold', async () => {
    const DAYS = Number(process.env.SW_DAYS ?? 57);
    const m1 = await klines('1m', DAYS + 1);
    const m1Index = new Map(m1.map((b, i) => [b.t, i]));
    const firstT = m1[0]!.t, lastT = m1.at(-1)!.t;
    const days = (lastT - firstT) / 86_400;
    const cut = firstT + (lastT - firstT) * (2 / 3);
    console.log(`\n=== gold sideways scalping, ${days.toFixed(1)} days of M1 for exits ===`);

    const rows: string[] = [];
    const results: Array<{ line: string; perDay: number; inP: number; outP: number }> = [];

    for (const tfName of ['M5', 'M15'] as const) {
      const tfMin = tfName === 'M5' ? 5 : 15;
      const bars = await klines(tfName === 'M5' ? '5m' : '15m', DAYS + 3);
      const c = bars.map((b) => b.c);
      const r14 = rsi(c, 14), r2 = rsi(c, 2), bb = bollinger(c), { adx, atr } = adxAtr(bars), k = stoch(bars);
      const hi20 = bars.map((_, i) => (i < 20 ? NaN : Math.max(...bars.slice(i - 20, i).map((b) => b.h))));
      const lo20 = bars.map((_, i) => (i < 20 ? NaN : Math.min(...bars.slice(i - 20, i).map((b) => b.l))));

      const rules: Array<[string, Rule]> = [
        ['BB+RSI14 30/70', (i) => (c[i]! < bb.lo[i]! && r14[i]! < 30 ? 1 : c[i]! > bb.up[i]! && r14[i]! > 70 ? -1 : 0)],
        ['BB re-entry', (i) => (c[i - 1]! < bb.lo[i - 1]! && c[i]! > bb.lo[i]! ? 1 : c[i - 1]! > bb.up[i - 1]! && c[i]! < bb.up[i]! ? -1 : 0)],
        ['RSI2 10/90', (i) => (r2[i]! < 10 ? 1 : r2[i]! > 90 ? -1 : 0)],
        ['RSI2 5/95', (i) => (r2[i]! < 5 ? 1 : r2[i]! > 95 ? -1 : 0)],
        ['Stoch cross 20/80', (i) => (k[i - 1]! < 20 && k[i]! >= 20 ? 1 : k[i - 1]! > 80 && k[i]! <= 80 ? -1 : 0)],
        ['Range edge fade', (i) => (bars[i]!.l <= lo20[i]! + 0.15 * atr[i]! && c[i]! > bars[i]!.o ? 1 : bars[i]!.h >= hi20[i]! - 0.15 * atr[i]! && c[i]! < bars[i]!.o ? -1 : 0)],
      ];
      const regimes: Array<[string, (i: number) => boolean]> = [
        ['ADX<20', (i) => adx[i]! < 20],
        ['ADX<25', (i) => adx[i]! < 25],
        ['any', () => true],
      ];
      const sessions: Array<[string, (t: number) => boolean]> = [
        ['all hours', () => true],
        ['London+NY', (t) => { const h = new Date(t * 1000).getUTCHours(); return h >= 7 && h < 20; }],
      ];

      for (const [rName, rule] of rules) for (const [gName, gate] of regimes) for (const [sName, sess] of sessions) {
        for (const spread of [0.25, 0.4]) for (const tp of [2, 3]) for (const sl of [2, 3, 5, 7]) {
          const MAX_HOLD = 60;
          const part = [{ n: 0, w: 0, money: 0 }, { n: 0, w: 0, money: 0 }];
          let busyUntil = 0, streak = 0, worst = 0, eq = 0, peak = 0, dd = 0, gross = 0, lost = 0;
          for (let i = 60; i < bars.length - 1; i++) {
            const t = bars[i]!.t + tfMin * 60; // signal at candle close
            if (t < firstT || t <= busyUntil || !Number.isFinite(adx[i]!) || !gate(i) || !sess(t)) continue;
            const dir = rule(i);
            if (!dir) continue;
            const start = m1Index.get(t);
            if (start == null) continue;
            const entry = c[i]!;
            let pnl: number | null = null, j = start;
            for (; j < Math.min(m1.length, start + MAX_HOLD); j++) {
              const b = m1[j]!;
              const hitSl = dir === 1 ? b.l <= entry - sl : b.h >= entry + sl;
              const hitTp = dir === 1 ? b.h >= entry + tp : b.l <= entry - tp;
              if (hitSl) { pnl = -sl; break; }
              if (hitTp) { pnl = tp; break; }
            }
            if (pnl == null) { j = Math.min(m1.length - 1, start + MAX_HOLD - 1); pnl = dir * (m1[j]!.c - entry); }
            busyUntil = m1[j]!.t + 60;
            const net = pnl - spread;
            const p = part[t < cut ? 0 : 1]!;
            p.n++; p.money += net; if (net > 0) p.w++;
            if (net > 0) { gross += net; streak = 0; } else { lost += net; streak++; worst = Math.max(worst, streak); }
            eq += net; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq);
          }
          const n = part[0]!.n + part[1]!.n;
          if (!n) continue;
          const money = part[0]!.money + part[1]!.money, w = part[0]!.w + part[1]!.w;
          const line = `${tfName} ${rName.padEnd(18)} ${gName.padEnd(6)} ${sName.padEnd(9)} spr ${spread.toFixed(2)} TP ${tp} SL ${String(sl).padEnd(2)} perDay=${(n / days).toFixed(1).padStart(5)} win=${String(Math.round((w / n) * 100)).padStart(3)}% $/day=${(money / days).toFixed(2).padStart(6)} PF=${(lost < 0 ? gross / -lost : 99).toFixed(2)} maxLossRun=${String(worst).padStart(2)} maxDD=$${dd.toFixed(0).padStart(4)} | IN $${part[0]!.money.toFixed(0)} | OUT $${part[1]!.money.toFixed(0)}`;
          results.push({ line, perDay: money / days, inP: part[0]!.money, outP: part[1]!.money });
        }
      }
    }
    const both = results.filter((r) => r.inP > 0 && r.outP > 0).sort((a, b) => b.perDay - a.perDay);
    console.log(`--- ${results.length} combinations; ${both.length} profitable in both halves. Best 30 of those: ---`);
    for (const r of both.slice(0, 30)) console.log(r.line);
    const sp40 = both.filter((r) => r.line.includes('spr 0.40'));
    console.log(`--- with spread 0.40 (wider, real-account case): ${sp40.length} profitable in both halves. Best 10: ---`);
    for (const r of sp40.slice(0, 10)) console.log(r.line);
    console.log('--- reference rows (spread 0.25, TP 2 / SL 3 and TP 3 / SL 3, ADX<20, all hours) ---');
    for (const r of results.filter((x) => x.line.includes('ADX<20') && x.line.includes('all hours') && x.line.includes('spr 0.25') && (x.line.includes('TP 2 SL 3 ') || x.line.includes('TP 3 SL 3 ')))) console.log(r.line);
    const neg = results.filter((r) => r.perDay < 0).length;
    console.log(`--- ${neg} of ${results.length} combinations lose money overall ---`);
    void rows;
  }, 1_800_000);
});
