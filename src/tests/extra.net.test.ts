import { describe, expect, it } from 'vitest';
import { deltaDivergence, smcPullback, type FlowCandle } from '@/lib/signals/extra';

/**
 * The live detectors are walked minute by minute over real history, the way the scanner calls them (a 500-candle M1
 * window, 250 M15 candles), to check they fire once per setup and about as often as the replay that justified them.
 * RUN_NET=1 npx vitest run -c vitest.net.config.ts src/tests/extra.net.test.ts
 */
async function klines(interval: string, days: number): Promise<FlowCandle[]> {
  const start = Date.now() - days * 86_400_000;
  const out: FlowCandle[] = [];
  let end = Date.now();
  for (let guard = 0; guard < 100; guard++) {
    const res = await fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=XAUUSDT&interval=${interval}&limit=1500&endTime=${end}`);
    const rows = (await res.json()) as unknown[][];
    if (!Array.isArray(rows) || !rows.length) break;
    out.unshift(...rows.map((r) => ({ time: Math.floor(Number(r[0]) / 1000), open: Number(r[1]), high: Number(r[2]), low: Number(r[3]), close: Number(r[4]), volume: Number(r[5]), takerBuy: Number(r[9]), isConfirmed: true })));
    end = Number(rows[0]![0]) - 1;
    if (end < start || rows.length < 1500) break;
  }
  return out.filter((b) => b.time * 1000 >= start);
}

describe.runIf(process.env.RUN_NET === '1')('extra strategies, live detectors', () => {
  it('fire once per setup at a sensible rate', async () => {
    const DAYS = 20;
    const m1 = await klines('1m', DAYS), m15 = await klines('15m', DAYS + 4);
    const smc = new Map<number, { dir: string; risk: number }>(), delta = new Set<number>();
    let hi15 = 0, calls = 0;
    for (let k = 600; k < m1.length; k++) {
      const now = m1[k]!.time + 60;
      while (hi15 < m15.length && m15[hi15]!.time + 900 <= now) hi15++;
      const closed15 = m15.slice(Math.max(0, hi15 - 250), hi15);
      const s = smcPullback(closed15, m1.slice(k - 499, k + 1));
      calls++;
      if (s && !smc.has(s.stamp)) smc.set(s.stamp, { dir: s.direction, risk: Math.abs(s.refPrice - s.stop!) });
      if (now % 900 === 0) { const d = deltaDivergence(m15.slice(Math.max(0, hi15 - 120), hi15)); if (d) delta.add(d.stamp); }
    }
    const span = (m1.at(-1)!.time - m1[600]!.time) / 86_400;
    const risks = [...smc.values()].map((x) => x.risk);
    const tradable = risks.filter((r) => r >= 1.5 && r <= 12).length;
    console.log(`SMC pullback: ${smc.size} setups in ${span.toFixed(1)} days (${(smc.size / span).toFixed(1)}/day), ${tradable} with a stop of 1.5 to 12; order flow divergence: ${delta.size} (${(delta.size / span).toFixed(1)}/day); ${calls} scanner passes`);
    expect(smc.size).toBeGreaterThan(5);
    expect(smc.size / span).toBeLessThan(6);
    expect(delta.size / span).toBeLessThan(6);
  }, 600_000);
});
