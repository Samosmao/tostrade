import { describe, expect, it } from 'vitest';
import { buildPreNewsBracket, buildPreNewsLevels, findPreNewsTarget, inferForexFactoryBias } from '@/lib/news/newsAiResearch';
import type { EconEvent } from '@/lib/news/newsService';

describe('Pre-News AI Research & Forex Factory Signal Helpers', () => {
  const mkEvent = (id: string, title: string, time: number, forecast = '180K', previous = '150K', impact: EconEvent['impact'] = 'High', currency = 'USD'): EconEvent => ({
    id, title, currency, impact, time, forecast, previous,
  });

  it('detects T-10m trigger window accurately before High-Impact USD news', () => {
    const release = 1_800_000_000;
    const events = [
      mkEvent('e1', 'Non-Farm Employment Change', release),
      mkEvent('e2', 'Unemployment Rate', release, '4.1%', '4.0%'),
    ];
    const before = findPreNewsTarget(events, release - 25 * 60);
    expect(before?.inTenMinWindow).toBe(false);
    expect(before?.bundle.length).toBe(2);

    const inside = findPreNewsTarget(events, release - 3 * 60);
    expect(inside?.inTenMinWindow).toBe(true);
    expect(inside?.minutesUntil).toBe(3);
  });

  it('infers Gold BUY/SELL bias from Forex Factory Forecast vs Previous', () => {
    const hike = mkEvent('f1', 'Federal Funds Rate', 1_800_000_000, '4.25%', '4.00%');
    expect(inferForexFactoryBias(hike)).toBe('SELL');

    const coolerCpi = mkEvent('f2', 'CPI m/m', 1_800_000_000, '-0.1%', '0.4%');
    expect(inferForexFactoryBias(coolerCpi)).toBe('BUY');

    const higherUnemp = mkEvent('f3', 'Unemployment Rate', 1_800_000_000, '4.3%', '4.0%');
    expect(inferForexFactoryBias(higherUnemp)).toBe('BUY');
  });

  it('builds clamped ATR SL/TP1/TP2 levels and 2-sided Bracket Plan', () => {
    const buy = buildPreNewsLevels('XAU/USD', 'BUY', 3650, 10);
    expect(buy.entry).toBe(3650);
    expect(buy.stopLoss).toBe(3634);
    expect(buy.tp1).toBe(3674);
    expect(buy.tp2).toBe(3698);

    const br = buildPreNewsBracket('XAU/USD', 3660, 3640, 3650, 10);
    expect(br).not.toBeNull();
    expect(br!.buyAbove).toBeGreaterThan(3660);
    expect(br!.sellBelow).toBeLessThan(3640);
    expect(br!.buyTp2).toBeGreaterThan(br!.buyTp1);
    expect(br!.sellTp2).toBeLessThan(br!.sellTp1);
  });
});
