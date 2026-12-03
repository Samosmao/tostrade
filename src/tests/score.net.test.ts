import { describe, it } from 'vitest';
import { SCORE, balancedConfirmation, scoreNow } from '@/lib/signals/scoreEngine';
import { sessionOf, vaAllows, valueArea, previousTradingSession, type Minute, type ValueArea } from '@/lib/signals/valueArea';
import type { OHLCVCandle } from '@/types/market';

/**
 * Replay of the trend score engine exactly as the scanner runs it: the newest 250 closed M15 and H1 candles at each close.
 * RUN_NET=1 SC_DAYS=180 npx vitest run -c vitest.net.config.ts src/tests/score.net.test.ts
 * SC_H1=1 gates on H1 confirmation (balancedConfirmation); SC_VA=1 gates on yesterday's value area. One signal per
 * trend leg either way (the streakStamp rule), so the comparison isolates what each gate costs or buys in trades.
 * A stop and a target in the same candle counts as the stop. Cost per trade in dollars: SC_COST (default 0.30).
 */
async function klines(interval: string, limit: number): Promise<OHLCVCandle[]> {
  const out: OHLCVCandle[] = [];
  let end: number | undefined;
  while (out.length < limit) {
    const res = await fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=XAUUSDT&interval=${interval}&limit=${Math.min(1500, limit - out.length)}${end ? `&endTime=${end}` : ''}`);
    const rows = (await res.json()) as unknown[][];
    if (!Array.isArray(rows) || !rows.length) break;
    out.unshift(...rows.map((r) => ({ time: Math.floor(Number(r[0]) / 1000), open: Number(r[1]), high: Number(r[2]), low: Number(r[3]), close: Number(r[4]), volume: Number(r[5]), isConfirmed: true })));
    end = Number(rows[0][0]) - 1;
    if (rows.length < 1500) break;
  }
  return out;
}

interface Trade { t: number; dir: number; entry: number; risk: number; stop: number; tp1Hit: boolean; res: 'tp2' | 'be' | 'sl' | null }

describe.runIf(process.env.RUN_NET === '1')('trend score engine replay', () => {
  it('replays M15 with the scanner window', async () => {
    const days = Number(process.env.SC_DAYS ?? 180);
    const cost = Number(process.env.SC_COST ?? 0.3);
    const WIN = Number(process.env.SC_WINDOW ?? 250);
    const m15 = await klines('15m', days * 96 + WIN + 10);
    const h1 = await klines('1h', days * 24 + WIN + 80);
    const start = Math.max(WIN, m15.length - days * 96);
    // SC_VA=1: yesterday's value area from Binance 1m volume must allow the trade (the order-flow rule).
    const useVa = process.env.SC_VA === '1';
    const levels = new Map<number, ValueArea | null>();
    let skippedVa = 0;
    if (useVa) {
      const m1 = (await klines('1m', (days + 3) * 1440)).map((c): Minute => ({ time: c.time, high: c.high, low: c.low, close: c.close, volume: c.volume ?? 0 }));
      const bySession = new Map<number, Minute[]>();
      for (const m of m1) { const id = sessionOf(m.time); (bySession.get(id) ?? bySession.set(id, []).get(id)!).push(m); }
      for (const [id, list] of bySession) levels.set(id, valueArea(list, id));
      console.log(`value areas for ${levels.size} days from ${m1.length} minutes`);
    }
    // SC_H1=1: H1 must confirm the M15 side (the balancedConfirmation gate the live scanner applies).
    const useH1 = process.env.SC_H1 === '1';
    const trades: Trade[] = [];
    let cur: Trade | null = null;
    let hEnd = 0;
    let skippedH1 = 0, skippedStreak = 0;
    // One shot per trend leg, same rule as the live scanner's streakStamp check: once a signal is taken for a
    // run of the same side, later candles of that same run do not open a second one.
    let takenStreak: { dir: number; streak: number } | null = null;
    for (let k = start; k < m15.length - 1; k++) {
      const bar = m15[k];
      if (cur) {
        const up = cur.dir > 0;
        if (up ? bar.low <= cur.stop : bar.high >= cur.stop) { cur.res = cur.tp1Hit ? 'be' : 'sl'; cur = null; }
        else {
          if (!cur.tp1Hit && (up ? bar.high >= cur.entry + SCORE.tp1R * cur.risk : bar.low <= cur.entry - SCORE.tp1R * cur.risk)) { cur.tp1Hit = true; cur.stop = cur.entry; }
          if (up ? bar.high >= cur.entry + SCORE.tp2R * cur.risk : bar.low <= cur.entry - SCORE.tp2R * cur.risk) { cur.res = 'tp2'; cur = null; }
        }
        continue;
      }
      const closeTime = bar.time + 900;
      while (hEnd < h1.length && h1[hEnd].time + 3600 <= closeTime) hEnd++;
      const h1Window = h1.slice(Math.max(0, hEnd - WIN), hEnd);
      const now = scoreNow(m15.slice(k - WIN + 1, k + 1), h1Window);
      if (!now.setup) continue;
      const dir = now.setup.direction === 'BUY' ? 1 : -1;
      if (takenStreak && takenStreak.dir === dir && takenStreak.streak === now.setup.streakStamp) { skippedStreak++; continue; }
      if (useH1 && !balancedConfirmation(h1Window, now.setup.direction, closeTime).allowed) { skippedH1++; continue; }
      if (useVa) {
        const prev = levels.get(previousTradingSession(closeTime));
        if (!prev || !vaAllows(now.setup.direction, bar.close, prev)) { skippedVa++; continue; }
      }
      takenStreak = { dir, streak: now.setup.streakStamp };
      cur = { t: closeTime, dir, entry: bar.close, risk: now.setup.risk, stop: bar.close - dir * now.setup.risk, tp1Hit: false, res: null };
      trades.push(cur);
    }
    const done = trades.filter((t) => t.res);
    const t0 = m15[start].time, span = m15.at(-1)!.time - t0;
    const part = (t: Trade) => Math.min(2, Math.floor(((t.t - t0) / span) * 3));
    // Three ways to take the same signals, in dollars at 0.01 lot (1 ounce):
    //  split   half at TP1, rest to TP2 or back at entry (needs two positions)
    //  tp1     one position closed at TP1
    //  tp2be   one position to TP2, stop to entry after TP1
    const plans: Record<string, (t: Trade) => number> = {
      split: (t) => (t.res === 'tp2' ? (SCORE.tp1R + SCORE.tp2R) / 2 : t.res === 'be' ? SCORE.tp1R / 2 : -1) * t.risk - cost,
      tp1: (t) => (t.tp1Hit ? SCORE.tp1R : -1) * t.risk - cost,
      tp2be: (t) => (t.res === 'tp2' ? SCORE.tp2R : t.res === 'be' ? 0 : -1) * t.risk - cost,
    };
    const daysRun = span / 86400;
    console.log(`--- TREND SCORE M15${useH1 ? ' + H1' : ''}${useVa ? ' + VALUE AREA' : ''}, ${daysRun.toFixed(0)} days, window ${WIN}, cost $${cost}${useH1 ? `, ${skippedH1} setups refused by H1` : ''}${useVa ? `, ${skippedVa} setups refused by the value area` : ''}, ${skippedStreak} setups skipped as an already-taken streak ---`);
    console.log(`trades ${done.length} (${(done.length / daysRun).toFixed(1)}/day)  TP1 reached ${(100 * done.filter((t) => t.tp1Hit).length / done.length).toFixed(0)}%  TP2 ${(100 * done.filter((t) => t.res === 'tp2').length / done.length).toFixed(0)}%  avg stop $${(done.reduce((n, t) => n + t.risk, 0) / done.length).toFixed(2)}`);
    const netR = done.reduce((n, t) => n + (t.res === 'tp2' ? 2.25 : t.res === 'be' ? 0.75 : -1) - cost / t.risk, 0);
    console.log(`net ${netR.toFixed(1)}R on the split plan`);
    for (const [name, pnl] of Object.entries(plans)) {
      const thirds = [0, 0, 0];
      let net = 0, peak = 0, dd = 0;
      for (const t of done) { const v = pnl(t); thirds[part(t)] += v; net += v; peak = Math.max(peak, net); dd = Math.max(dd, peak - net); }
      console.log(`${name.padEnd(6)} net $${net.toFixed(0)}  per day $${(net / daysRun).toFixed(2)}  thirds ${thirds.map((v) => v.toFixed(0)).join(' / ')}  max drawdown $${dd.toFixed(0)}`);
    }
    let run = 0, worst = 0;
    for (const t of done) { run = t.tp1Hit ? 0 : run + 1; worst = Math.max(worst, run); }
    console.log(`longest run of stops ${worst}`);
  }, 600_000);
});
