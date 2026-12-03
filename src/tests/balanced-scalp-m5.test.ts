import { describe, expect, it } from 'vitest';
import {
  BALANCED_SCALP_M5,
  balancedScalpCooldownBlocks,
  balancedScalpLevels,
  calculateSmallAccountLot,
  evaluateBalancedScalpM5,
  isDuplicateScalpStamp,
  lastClosedIndex,
} from '@/lib/signals/balancedScalpM5';
import type { OHLCVCandle } from '@/types/market';

function makeRealisticTrend(seconds: number, dir: 'up' | 'down', count = 90, base = 3600): OHLCVCandle[] {
  let price = base;
  return Array.from({ length: count }, (_, i) => {
    const sign = dir === 'up' ? 1 : -1;
    const move = i % 3 === 2 ? -0.68 * sign : 0.45 * sign;
    const open = price;
    const close = open + move;
    price = close;
    return {
      time: 1_700_000_000 + i * seconds,
      open,
      high: Math.max(open, close) + 0.35,
      low: Math.min(open, close) - 0.35,
      close,
      volume: 100,
      isConfirmed: true,
    };
  });
}

describe('Candidate Strategy: Balanced Scalp M5 (Pullback + Momentum)', () => {
  it('detects a valid BUY entry with clamped SL ($5-$10) and 1.2R / 3.0R targets', () => {
    const h1 = makeRealisticTrend(3600, 'up', 90, 3550);
    h1[h1.length - 1]!.close -= 0.35;
    const endTime = h1.at(-1)!.time + 3600;
    const m15 = makeRealisticTrend(900, 'up', 90, 3570).map((c, i, arr) => ({
      ...c,
      time: endTime - (arr.length - i) * 900,
    }));
    const lastM15 = m15[m15.length - 1]!;
    lastM15.open = lastM15.close - 0.5;
    lastM15.low = lastM15.open - 1.2;

    const m5 = makeRealisticTrend(300, 'up', 90, 3580).map((c, i, arr) => ({
      ...c,
      time: endTime - (arr.length - i) * 300,
    }));
    const prev = m5[m5.length - 2]!;
    const last = m5[m5.length - 1]!;
    last.open = prev.close;
    last.low = prev.close - 0.1;
    last.close = prev.high + 0.15;
    last.high = last.close + 0.1;

    const res = evaluateBalancedScalpM5(m5, m15, h1);
    expect(res.signal, res.reason).not.toBeNull();
    expect(res.direction).toBe('BUY');
    expect(['A', 'B']).toContain(res.grade);
    expect(res.signal!.risk).toBeGreaterThanOrEqual(BALANCED_SCALP_M5.minSl);
    expect(res.signal!.risk).toBeLessThanOrEqual(BALANCED_SCALP_M5.maxSl);

    const lv = balancedScalpLevels('BUY', res.signal!.close, res.signal!.risk);
    expect(lv.stopLoss).toBeCloseTo(res.signal!.close - res.signal!.risk, 2);
    expect(lv.tp1).toBeCloseTo(res.signal!.close + 1.2 * res.signal!.risk, 2);
    expect(lv.tp2).toBeCloseTo(res.signal!.close + 3.0 * res.signal!.risk, 2);
  });

  it('detects a valid SELL entry with inverted SL / TP1 / TP2 levels', () => {
    const h1 = makeRealisticTrend(3600, 'down', 90, 3750);
    h1[h1.length - 1]!.close += 0.35;
    const endTime = h1.at(-1)!.time + 3600;
    const m15 = makeRealisticTrend(900, 'down', 90, 3720).map((c, i, arr) => ({
      ...c,
      time: endTime - (arr.length - i) * 900,
    }));
    const lastM15 = m15[m15.length - 1]!;
    lastM15.open = lastM15.close + 0.5;
    lastM15.high = lastM15.open + 1.2;

    const m5 = makeRealisticTrend(300, 'down', 90, 3700).map((c, i, arr) => ({
      ...c,
      time: endTime - (arr.length - i) * 300,
    }));
    const prev = m5[m5.length - 2]!;
    const last = m5[m5.length - 1]!;
    last.open = prev.close;
    last.high = prev.close + 0.1;
    last.close = prev.low - 0.15;
    last.low = last.close - 0.1;

    const res = evaluateBalancedScalpM5(m5, m15, h1);
    expect(res.signal, res.reason).not.toBeNull();
    expect(res.direction).toBe('SELL');
    expect(['A', 'B']).toContain(res.grade);

    const lv = balancedScalpLevels('SELL', res.signal!.close, res.signal!.risk);
    expect(lv.stopLoss).toBeCloseTo(res.signal!.close + res.signal!.risk, 2);
    expect(lv.tp1).toBeCloseTo(res.signal!.close - 1.2 * res.signal!.risk, 2);
    expect(lv.tp2).toBeCloseTo(res.signal!.close - 3.0 * res.signal!.risk, 2);
  });

  it('returns WAIT when H1 opposes M5/M15 or when latest M5 candle is not confirmed', () => {
    const h1 = makeRealisticTrend(3600, 'down', 90, 3700);
    const endTime = h1.at(-1)!.time + 3600;
    const m15 = makeRealisticTrend(900, 'up', 90, 3570).map((c, i, arr) => ({ ...c, time: endTime - (arr.length - i) * 900 }));
    const m5 = makeRealisticTrend(300, 'up', 90, 3580).map((c, i, arr) => ({ ...c, time: endTime - (arr.length - i) * 300 }));
    expect(evaluateBalancedScalpM5(m5, m15, h1).grade).toBe('WAIT');

    const unconfirmedM5 = [...m5.slice(0, -1), { ...m5.at(-1)!, isConfirmed: false }];
    expect(evaluateBalancedScalpM5(unconfirmedM5, m15, makeRealisticTrend(3600, 'up', 90, 3550)).grade).toBe('WAIT');
  });

  it('aligns timestamps strictly without lookahead', () => {
    const h1 = makeRealisticTrend(3600, 'up', 10, 3600);
    // Bar 5 starts at t0 + 5*3600 and closes at t0 + 6*3600
    const t5Close = h1[5]!.time + 3600;
    expect(lastClosedIndex(h1, 3600, t5Close - 1)).toBe(4);
    expect(lastClosedIndex(h1, 3600, t5Close)).toBe(5);
  });

  it('enforces 3-candle M5 cooldown after SL and prevents duplicate stamps', () => {
    const now = 1_750_000_000;
    const sl2BarsAgo = { direction: 'BUY', status: 'SL', closedAt: new Date((now - 600) * 1000) };
    const sl4BarsAgo = { direction: 'BUY', status: 'SL', closedAt: new Date((now - 1200) * 1000) };
    expect(balancedScalpCooldownBlocks('BUY', sl2BarsAgo, now)).toBe(true);
    expect(balancedScalpCooldownBlocks('SELL', sl2BarsAgo, now)).toBe(false);
    expect(balancedScalpCooldownBlocks('BUY', sl4BarsAgo, now)).toBe(false);

    expect(isDuplicateScalpStamp(1000, 1000)).toBe(true);
    expect(isDuplicateScalpStamp(1300, 1000)).toBe(false);
    expect(isDuplicateScalpStamp(1000, null)).toBe(false);
  });

  it('sizes lots safely for small accounts and skips when minimum lot exceeds risk limit', () => {
    // $100 account, 0.5% risk = $0.50 max risk, SL $8 -> min 0.01 lot risks $8 -> MUST SKIP
    const tiny = calculateSmallAccountLot({
      balance: 100,
      riskPct: 0.5,
      slDistance: 8,
      contractSize: 100,
      volumeMin: 0.01,
      volumeStep: 0.01,
      volumeMax: 5,
    });
    expect(tiny.ok).toBe(false);
    if (!tiny.ok) {
      expect(tiny.skipped).toBe(true);
      expect(tiny.minLotRiskMoney).toBe(8);
      expect(tiny.maxAllowedRiskMoney).toBe(0.5);
    }

    // $2000 account, default 0.5% risk = $10 max risk, SL $8 -> 0.01 lot ($8 risk = 0.4%)
    const med = calculateSmallAccountLot({
      balance: 2000,
      slDistance: 8,
      contractSize: 100,
      volumeMin: 0.01,
      volumeStep: 0.01,
      volumeMax: 5,
    });
    expect(med.ok).toBe(true);
    if (med.ok) {
      expect(med.totalLots).toBe(0.01);
      expect(med.lotsA).toBe(0.01);
      expect(med.lotsB).toBe(0);
      expect(med.actualRiskPct).toBeLessThanOrEqual(0.5);
    }

    // $4000 account, 0.9% requested -> clamped to max 1.0% ($40), SL $8 -> 0.05 lot split 0.02 + 0.03
    const capped = calculateSmallAccountLot({
      balance: 4000,
      riskPct: 2.5,
      slDistance: 8,
      contractSize: 100,
      volumeMin: 0.01,
      volumeStep: 0.01,
      volumeMax: 5,
    });
    expect(capped.ok).toBe(true);
    if (capped.ok) {
      expect(capped.totalLots).toBe(0.05);
      expect(capped.lotsA).toBe(0.02);
      expect(capped.lotsB).toBe(0.03);
      expect(capped.actualRiskPct).toBeLessThanOrEqual(1.0);
    }
  });
});
