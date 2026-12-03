import { describe, expect, it } from 'vitest';
import { deskSymbolForBroker, ladderDistances, ladderLevels, toDeskSymbol } from '@/lib/market/symbols';
import { getMarketStatus } from '@/lib/market/calendar';
import { sizeOrder } from '@/lib/autotrade';
import { SCAN_STRATEGIES, normalizeSelection, suggestedMinAgree } from '@/lib/signals/strategySelection';

// Pure rules, no network. Named *.net.test.ts so it runs under vitest.net.config.ts, which needs no database:
// npx vitest run -c vitest.net.config.ts src/tests/symbols.rules.net.test.ts
describe('desk symbols', () => {
  it('keeps the gold ladder the owner chose: TP 15 / 22.5 / 37.5 and stop 10 from entry', () => {
    expect(ladderLevels('XAU/USD', 'BUY', 3550)).toEqual({ stopLoss: 3540, tp1: 3565, tp2: 3572.5, tp3: 3587.5 });
    expect(ladderLevels('XAU/USD', 'SELL', 3550)).toEqual({ stopLoss: 3560, tp1: 3535, tp2: 3527.5, tp3: 3512.5 });
  });

  it('starts gold on trend-only signals and bitcoin on skip-sideways, until the admin picks', () => {
    expect(normalizeSelection(undefined, 'XAU/USD').regimeMode).toBe('TRENDING_ONLY');
    expect(normalizeSelection(undefined, 'BTC/USD').regimeMode).toBe('NOT_RANGING');
    expect(normalizeSelection({ regimeMode: 'ALL' }, 'XAU/USD').regimeMode).toBe('ALL');
  });

  it('scales the bitcoin ladder with price: 0.3 / 0.45 / 0.75 % and a 0.45 % stop', () => {
    expect(ladderDistances('BTC/USD', 100_000)).toEqual({ stop: 450, tp: [300, 450, 750] });
    expect(ladderLevels('BTC/USD', 'SELL', 100_000)).toEqual({ stopLoss: 100_450, tp1: 99_700, tp2: 99_550, tp3: 99_250 });
    // Half the price, half the distance: the levels follow the market instead of a fixed dollar amount.
    expect(ladderDistances('BTC/USD', 50_000).tp[0]).toBe(150);
  });

  it('maps broker instrument names to desk symbols and rejects everything else', () => {
    expect(deskSymbolForBroker('XAUUSDm')).toBe('XAU/USD');
    expect(deskSymbolForBroker('GOLD')).toBe('XAU/USD');
    expect(deskSymbolForBroker('BTCUSDm')).toBe('BTC/USD');
    expect(deskSymbolForBroker('EURUSDm')).toBeNull();
  });

  it('treats rows without a symbol as gold', () => {
    expect(toDeskSymbol(undefined)).toBe('XAU/USD');
    expect(toDeskSymbol('BTC/USD')).toBe('BTC/USD');
  });

  it('opens bitcoin on a Saturday while gold is closed', () => {
    const saturday = new Date('2026-11-21T10:00:00Z');
    expect(getMarketStatus('XAU/USD', saturday).isOpen).toBe(false);
    expect(getMarketStatus('BTC/USD', saturday).isOpen).toBe(true);
  });

  it('sizes a bitcoin trade from its own contract size', () => {
    // 1 lot = 1 BTC: 1% of 100 at a 450 stop is far below the 0.01 minimum, so the trade is skipped, not over-risked.
    expect(sizeOrder({ sizingMode: 'RISK', fixedLot: 0.01, riskPct: 1, balance: 100, slDistance: 450, contractSize: 1, volumeMin: 0.01, volumeStep: 0.01, volumeMax: 10 }).ok).toBe(false);
    // A fixed 0.01 lot cannot be halved, so it goes in one leg.
    expect(sizeOrder({ sizingMode: 'FIXED', fixedLot: 0.01, riskPct: 1, balance: 100, slDistance: 450, contractSize: 1, volumeMin: 0.01, volumeStep: 0.01, volumeMax: 10 })).toEqual({ ok: true, lotsA: 0.01, lotsB: 0 });
  });

  it('keeps every strategy and the rule of four until the admin picks a set', () => {
    const all = SCAN_STRATEGIES.map((x) => x.id);
    expect(all.length).toBe(8);
    expect(normalizeSelection(undefined).regimeMode).toBe('NOT_RANGING');
    expect(normalizeSelection({ regimeMode: 'TRENDING_ONLY' }).regimeMode).toBe('TRENDING_ONLY');
    expect(normalizeSelection({ regimeMode: 'nonsense' }).regimeMode).toBe('NOT_RANGING');
    expect(normalizeSelection(undefined)).toMatchObject({ ids: all, minAgree: 4 });
    expect(normalizeSelection({ ids: [] })).toMatchObject({ ids: all, minAgree: 4 });
  });

  it('runs only the ticked strategies and never asks for more agreement than is possible', () => {
    const two = normalizeSelection({ ids: ['preset-sr-reversal', 'preset-ema-trend', 'not-a-strategy'], minAgree: 5 });
    expect(two.ids.sort()).toEqual(['preset-ema-trend', 'preset-sr-reversal']);
    expect(two.minAgree).toBe(2);
    expect(normalizeSelection({ ids: ['preset-sr-reversal', 'preset-ema-trend'], minAgree: 1 }).minAgree).toBe(1);
    // No number given: more than half, capped at four.
    expect([1, 2, 3, 5, 8].map(suggestedMinAgree)).toEqual([1, 2, 2, 3, 4]);
  });
});
