import { describe, expect, it } from 'vitest';
import { computeConfluence } from '@/lib/indicators/confluence';

const H = 3600;
// Strong bodies, so the momentum rule can pass on a rising series.
const bar = (time: number, close: number) => ({ time, open: close - 2.5, high: close + 0.5, low: close - 3, close, volume: 1, isConfirmed: true });

/** Gold-like hours: trades Mon-Fri, daily pause 21:00-22:00 UTC, closed from Friday 21:00 to Sunday 23:00 UTC. */
function goldWeek(): ReturnType<typeof bar>[] {
  const bars: ReturnType<typeof bar>[] = [];
  const mon1 = Date.UTC(2026, 10, 16) / 1000; // Monday 16 Nov 2026
  let price = 3500;
  for (let d = 0; d < 5; d++) {
    for (let h = 0; h < 24; h++) {
      if (h === 21) continue;
      if (d === 4 && h >= 21) break; // Friday close
      bars.push(bar(mon1 + d * 86400 + h * H, (price += 0.5)));
    }
  }
  const sunOpen = mon1 + 6 * 86400 + 23 * H; // Sunday 22 Nov 23:00 UTC
  for (let k = 0; k < 10; k++) bars.push(bar(sunOpen + k * H, (price += 3)));
  return bars;
}

describe('confluence across a weekend', () => {
  const bars = goldWeek();
  const points = computeConfluence(bars, H, Infinity);
  const fridayHigh = Math.max(...bars.filter((b) => new Date(b.time * 1000).getUTCDay() === 5).map((b) => b.high));

  it('on Monday the previous day is Friday, not the Sunday reopen hour', () => {
    const monday = points.at(-1)!;
    expect(monday.previousHigh).toBe(fridayHigh);
    expect(monday.midpoint).not.toBeNull();
  });

  it('the reopen starts a complete day and session, so the opening-bias rule can pass', () => {
    const monday = points.at(-1)!;
    expect(monday.dayOpen).not.toBeNull();
    expect(monday.sessionOpen).not.toBeNull();
    expect(monday.rules.every((r) => r.passed)).toBe(true);
    expect(monday.action).toBe('BUY');
  });

  it('a market that never closes keeps Sunday as its own day', () => {
    const start = Date.UTC(2026, 10, 21) / 1000; // Saturday
    const btc = Array.from({ length: 72 }, (_, i) => bar(start + i * H, 60000 + i * 10));
    const out = computeConfluence(btc, H, Infinity);
    const sundayNoon = out.find((p) => p.time === start + 86400 + 12 * H)!;
    const saturdayHigh = Math.max(...btc.slice(0, 24).map((b) => b.high));
    expect(sundayNoon.previousHigh).toBe(saturdayHigh);
  });
});
