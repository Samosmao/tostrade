import { describe, it } from 'vitest';

/**
 * Many-small-trades study for gold (owner's request, 24 Nov 2026): can frequent scalps with small targets pay
 * after spread? Signals on M1 and M5 closes, exits walked on M1 (a minute touching stop and target is a loss),
 * one 0.01 position at a time, closed at market after 90 minutes. The period is cut in three; a rule counts as
 * robust only if every third is profitable and it traded at least 150 times.
 *
 * RUN_NET=1 SC_DAYS=120 npx vitest run -c vitest.net.config.ts src/tests/scalp.net.test.ts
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

function ema(c: number[], n: number): number[] {
  const out = new Array<number>(c.length).fill(NaN);
  const k = 2 / (n + 1);
  let e = c[0]!;
  for (let i = 0; i < c.length; i++) { e = i === 0 ? c[0]! : c[i]! * k + e * (1 - k); if (i >= n) out[i] = e; }
  return out;
}
function rsi(c: number[], n: number): number[] {
  const out = new Array<number>(c.length).fill(NaN);
  let g = 0, l = 0;
  for (let i = 1; i < c.length; i++) {
    const d = c[i]! - c[i - 1]!, up = Math.max(d, 0), dn = Math.max(-d, 0);
    if (i <= n) { g += up; l += dn; if (i === n) { g /= n; l /= n; out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); } continue; }
    g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n;
    out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return out;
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
/** Highest high / lowest low of the n bars before i (not including i). */
function channel(b: Bar[], n: number) {
  const hi = new Array<number>(b.length).fill(NaN), lo = new Array<number>(b.length).fill(NaN);
  for (let i = n; i < b.length; i++) { let h = -Infinity, l = Infinity; for (let j = i - n; j < i; j++) { if (b[j]!.h > h) h = b[j]!.h; if (b[j]!.l < l) l = b[j]!.l; } hi[i] = h; lo[i] = l; }
  return { hi, lo };
}

type Rule = (i: number) => 1 | -1 | 0;

describe.runIf(process.env.RUN_NET === '1')('gold scalping study', () => {
  it('replays frequent small-target rules', async () => {
    const DAYS = Number(process.env.SC_DAYS ?? 120);
    const m1 = await klines('1m', DAYS);
    const m1Index = new Map(m1.map((b, i) => [b.t, i]));
    const firstT = m1[0]!.t, lastT = m1.at(-1)!.t;
    const days = (lastT - firstT) / 86_400;
    const third = (t: number) => Math.min(2, Math.floor(((t - firstT) / (lastT - firstT)) * 3));
    console.log(`\n=== gold scalping study: ${days.toFixed(1)} days, ${m1.length} M1 candles ===`);

    const results: Array<{ line: string; perDay: number; parts: number[]; n: number; spread: number }> = [];

    for (const tfName of ['M1', 'M5'] as const) {
      const tfMin = tfName === 'M1' ? 1 : 5;
      const bars = tfName === 'M1' ? m1 : await klines('5m', DAYS + 2);
      const c = bars.map((b) => b.c);
      const e9 = ema(c, 9), e20 = ema(c, 20), e21 = ema(c, 21), e50 = ema(c, 50), e200 = ema(c, 200);
      const r2 = rsi(c, 2), { adx, atr } = adxAtr(bars), ch = channel(bars, 20);
      const up = (i: number) => e50[i]! > e200[i]! && c[i]! > e200[i]!;
      const down = (i: number) => e50[i]! < e200[i]! && c[i]! < e200[i]!;

      // Opening range breakout: first 30 minutes of London (07:00 UTC) and New York (13:30 UTC); one trade per side per session.
      const orb = new Array<1 | -1 | 0>(bars.length).fill(0);
      {
        let key = '', hi = -Infinity, lo = Infinity, usedUp = false, usedDn = false;
        for (let i = 0; i < bars.length; i++) {
          const d = new Date(bars[i]!.t * 1000), mins = d.getUTCHours() * 60 + d.getUTCMinutes();
          const sess = mins >= 420 && mins < 630 ? 'L' : mins >= 810 && mins < 1020 ? 'N' : '';
          if (!sess) { key = ''; continue; }
          const k = `${d.toISOString().slice(0, 10)}${sess}`, open = sess === 'L' ? 420 : 810;
          if (k !== key) { key = k; hi = -Infinity; lo = Infinity; usedUp = false; usedDn = false; }
          if (mins < open + 30) { hi = Math.max(hi, bars[i]!.h); lo = Math.min(lo, bars[i]!.l); continue; }
          if (!usedUp && c[i]! > hi) { orb[i] = 1; usedUp = true; } else if (!usedDn && c[i]! < lo) { orb[i] = -1; usedDn = true; }
        }
      }

      const rules: Array<[string, Rule]> = [
        ['EMA20 pullback in trend', (i) => (up(i) && bars[i]!.l <= e20[i]! && c[i]! > e20[i]! && c[i]! > bars[i]!.o ? 1 : down(i) && bars[i]!.h >= e20[i]! && c[i]! < e20[i]! && c[i]! < bars[i]!.o ? -1 : 0)],
        ['RSI2 dip with trend', (i) => (up(i) && r2[i]! < 10 ? 1 : down(i) && r2[i]! > 90 ? -1 : 0)],
        ['3-bar pullback in trend', (i) => (up(i) && c[i - 2]! < c[i - 3]! && c[i - 1]! < c[i - 2]! && c[i]! > bars[i]!.o ? 1 : down(i) && c[i - 2]! > c[i - 3]! && c[i - 1]! > c[i - 2]! && c[i]! < bars[i]!.o ? -1 : 0)],
        ['Momentum burst follow', (i) => (Math.abs(c[i]! - bars[i]!.o) > 1.5 * atr[i - 1]! ? (c[i]! > bars[i]!.o ? 1 : -1) : 0)],
        ['Momentum burst fade', (i) => (Math.abs(c[i]! - bars[i]!.o) > 1.5 * atr[i - 1]! ? (c[i]! > bars[i]!.o ? -1 : 1) : 0)],
        ['Channel-20 breakout', (i) => (c[i]! > ch.hi[i]! ? 1 : c[i]! < ch.lo[i]! ? -1 : 0)],
        ['Channel breakout + trend', (i) => (c[i]! > ch.hi[i]! && up(i) ? 1 : c[i]! < ch.lo[i]! && down(i) ? -1 : 0)],
        ['EMA9/21 cross + trend', (i) => (e9[i - 1]! <= e21[i - 1]! && e9[i]! > e21[i]! && c[i]! > e200[i]! ? 1 : e9[i - 1]! >= e21[i - 1]! && e9[i]! < e21[i]! && c[i]! < e200[i]! ? -1 : 0)],
        ['Session open range break', (i) => orb[i]!],
      ];
      const regimes: Array<[string, (i: number) => boolean]> = [
        ['any', () => true], ['ADX>=25', (i) => adx[i]! >= 25], ['ADX>=20', (i) => adx[i]! >= 20], ['ADX<20', (i) => adx[i]! < 20],
      ];
      const sessions: Array<[string, (t: number) => boolean]> = [
        ['all hours', () => true],
        ['London+NY', (t) => { const h = new Date(t * 1000).getUTCHours(); return h >= 7 && h < 20; }],
      ];
      const MAX_HOLD = 90;
      for (const [rName, rule] of rules) for (const [gName, gate] of regimes) for (const [sName, sess] of sessions) {
        // Signals do not depend on target, stop or spread: find them once.
        const sig: Array<{ start: number; dir: 1 | -1; entry: number; t: number }> = [];
        for (let i = 210; i < bars.length - 1; i++) {
          const t = bars[i]!.t + tfMin * 60;
          if (!Number.isFinite(adx[i]!) || !Number.isFinite(e200[i]!) || !gate(i) || !sess(t)) continue;
          const dir = rule(i);
          if (!dir) continue;
          const start = m1Index.get(t);
          if (start != null) sig.push({ start, dir, entry: c[i]!, t });
        }
        if (!sig.length) continue;
        for (const tp of [2, 3, 5, 7]) for (const sl of [3, 5, 7]) {
          const trades: Array<{ pnl: number; t: number }> = [];
          let busy = -1;
          for (const s of sig) {
            if (s.start <= busy) continue;
            let pnl: number | null = null, j = s.start;
            for (; j < Math.min(m1.length, s.start + MAX_HOLD); j++) {
              const b = m1[j]!;
              if (s.dir === 1 ? b.l <= s.entry - sl : b.h >= s.entry + sl) { pnl = -sl; break; }
              if (s.dir === 1 ? b.h >= s.entry + tp : b.l <= s.entry - tp) { pnl = tp; break; }
            }
            if (pnl == null) { j = Math.min(m1.length - 1, s.start + MAX_HOLD - 1); pnl = s.dir * (m1[j]!.c - s.entry); }
            busy = j;
            trades.push({ pnl, t: s.t });
          }
          for (const spread of [0.25, 0.4]) {
            const parts = [0, 0, 0];
            let w = 0, money = 0, gross = 0, lost = 0, eq = 0, peak = 0, dd = 0, run = 0, worst = 0;
            for (const tr of trades) {
              const net = tr.pnl - spread;
              parts[third(tr.t)]! += net; money += net;
              if (net > 0) { w++; gross += net; run = 0; } else { lost += net; run++; worst = Math.max(worst, run); }
              eq += net; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq);
            }
            const n = trades.length;
            results.push({ n, spread, perDay: money / days, parts,
              line: `${tfName} ${rName.padEnd(25)} ${gName.padEnd(7)} ${sName.padEnd(9)} spr ${spread.toFixed(2)} TP ${tp} SL ${sl} perDay=${(n / days).toFixed(1).padStart(5)} win=${String(Math.round((w / n) * 100)).padStart(3)}% $/day=${(money / days).toFixed(2).padStart(6)} PF=${(lost < 0 ? gross / -lost : 99).toFixed(2)} lossRun=${String(worst).padStart(2)} maxDD=$${dd.toFixed(0).padStart(4)} | thirds $${parts.map((x) => x.toFixed(0)).join(' / ')}` });
          }
        }
      }
    }
    const robust = (r: (typeof results)[number]) => r.parts.every((x) => x > 0) && r.n >= 150;
    for (const spread of [0.25, 0.4]) {
      const set = results.filter((r) => r.spread === spread);
      const good = set.filter(robust).sort((a, b) => b.perDay - a.perDay);
      console.log(`--- spread ${spread.toFixed(2)}: ${set.length} combinations, ${set.filter((r) => r.perDay > 0).length} profitable overall, ${good.length} robust (every third positive, 150+ trades). Best 20: ---`);
      for (const r of good.slice(0, 20)) console.log(r.line);
    }
    console.log('--- best row of each rule at spread 0.40, robust or not ---');
    const byRule = new Map<string, (typeof results)[number]>();
    for (const r of results.filter((x) => x.spread === 0.4 && x.n >= 150)) { const k = r.line.slice(0, 28); if (!byRule.has(k) || byRule.get(k)!.perDay < r.perDay) byRule.set(k, r); }
    for (const r of byRule.values()) console.log(r.line);
  }, 1_800_000);
});
