import { describe, expect, it } from 'vitest';
import {
  analyzePostNewsReaction,
  buildPreNewsBracket,
  buildPreNewsLevels,
  findPreNewsTarget,
  inferForexFactoryBias,
} from '@/lib/news/newsAiResearch';
import type { EconEvent } from '@/lib/news/newsService';
import type { OHLCVCandle } from '@/types/market';

describe('Pre-News & Post-News AI Research Helpers', () => {
  const mkEvent = (id: string, title: string, time: number, forecast = '180K', previous = '150K', impact: EconEvent['impact'] = 'High', currency = 'USD'): EconEvent => ({
    id, title, currency, impact, time, forecast, previous,
  });

  it('detects Stage 1 (T-3m) and Stage 2 (T+3m) windows accurately for High-Impact USD news', () => {
    const release = 1_800_000_000;
    const events = [
      mkEvent('e1', 'Non-Farm Employment Change', release),
      mkEvent('e2', 'Unemployment Rate', release, '4.1%', '4.0%'),
    ];
    const before = findPreNewsTarget(events, release - 25 * 60);
    expect(before?.inTenMinWindow).toBe(false);
    expect(before?.inPostNewsWindow).toBe(false);
    expect(before?.phase).toBe('UPCOMING');
    expect(before?.bundle.length).toBe(2);

    const pre = findPreNewsTarget(events, release - 3 * 60);
    expect(pre?.inTenMinWindow).toBe(true);
    expect(pre?.inPostNewsWindow).toBe(false);
    expect(pre?.phase).toBe('PRE_NEWS');
    expect(pre?.minutesUntil).toBe(3);

    const post = findPreNewsTarget(events, release + 3 * 60);
    expect(post?.inTenMinWindow).toBe(false);
    expect(post?.inPostNewsWindow).toBe(true);
    expect(post?.phase).toBe('POST_NEWS');
    expect(post?.minutesUntil).toBe(-3);
  });

  it('detects stop-hunt spike-up-then-dump and spike-down-then-rally reactions at T+3m', () => {
    const release = 1_800_000_000;
    const mkCandle = (time: number, open: number, high: number, low: number, close: number): OHLCVCandle => ({
      time, open, high, low, close, volume: 100, isConfirmed: true,
    });

    // Example: Gold spikes +$30 up at news release then reverses -$20 below pre-news price
    const stopHuntSell = analyzePostNewsReaction(
      'XAU/USD',
      [
        mkCandle(release - 300, 3800, 3803, 3798, 3800),
        mkCandle(release, 3800, 3830, 3778, 3780),
      ],
      release,
      3780,
    );
    expect(stopHuntSell?.verdict).toBe('STOP_HUNT_UP_THEN_DOWN');
    expect(stopHuntSell?.upSpike).toBe(30);
    expect(stopHuntSell?.netMove).toBe(-20);

    // Example: Gold spikes -$25 down then rallies +$18 above pre-news price
    const stopHuntBuy = analyzePostNewsReaction(
      'XAU/USD',
      [
        mkCandle(release - 300, 3800, 3802, 3797, 3800),
        mkCandle(release, 3800, 3822, 3775, 3818),
      ],
      release,
      3818,
    );
    expect(stopHuntBuy?.verdict).toBe('STOP_HUNT_DOWN_THEN_UP');
    expect(stopHuntBuy?.downSpike).toBe(25);
    expect(stopHuntBuy?.netMove).toBe(18);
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
