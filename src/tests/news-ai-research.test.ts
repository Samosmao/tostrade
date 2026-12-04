import { describe, expect, it } from 'vitest';
import { buildPreNewsLevels, findPreNewsTarget } from '@/lib/news/newsAiResearch';
import type { EconEvent } from '@/lib/news/newsService';

describe('Pre-News AI Research & T-10m Signal Helpers', () => {
  const mkEvent = (id: string, title: string, time: number, impact: EconEvent['impact'] = 'High', currency = 'USD'): EconEvent => ({
    id,
    title,
    currency,
    impact,
    time,
    forecast: '180K',
    previous: '150K',
  });

  it('detects T-10m trigger window accurately before High-Impact USD news', () => {
    const release = 1_800_000_000;
    const events = [
      mkEvent('e1', 'Non-Farm Employment Change', release, 'High', 'USD'),
      mkEvent('e2', 'Unemployment Rate', release, 'High', 'USD'),
    ];
    const before = findPreNewsTarget(events, release - 25 * 60);
    expect(before?.inTenMinWindow).toBe(false);
    expect(before?.minutesUntil).toBe(25);
    expect(before?.bundle.length).toBe(2);

    const inside = findPreNewsTarget(events, release - 8 * 60);
    expect(inside?.inTenMinWindow).toBe(true);
    expect(inside?.minutesUntil).toBe(8);
  });

  it('builds clamped ATR SL/TP1/TP2 levels for BUY/SELL and nulls for WAIT', () => {
    const buy = buildPreNewsLevels('XAU/USD', 'BUY', 3650, 10);
    expect(buy.entry).toBe(3650);
    expect(buy.stopLoss).toBe(3634);
    expect(buy.tp1).toBe(3674);
    expect(buy.tp2).toBe(3698);

    const wait = buildPreNewsLevels('XAU/USD', 'WAIT', 3650, 10);
    expect(wait.entry).toBeNull();
    expect(wait.stopLoss).toBeNull();
  });
});
