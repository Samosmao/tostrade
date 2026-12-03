import { describe, expect, it } from 'vitest';
import { legProfit, matchNewPosition, nextLegToSend, orderOutcome, parseBrokerState, planLegs, protectionPrices, shouldArmBreakEven, type BrokerState } from '@/lib/exness/executorLogic';
import type { TradePosition } from '@/lib/exness/tradeClient';

const state = (legs: BrokerState['legs'], extra: Partial<BrokerState> = {}): BrokerState => ({ via: 'EXNESS_API', instrument: 'XAUUSD', digits: 3, sl: 15, startedAt: 1_000_000, legs, ...extra });
const pos = (id: string, side: 'buy' | 'sell', volume: number, createdAt: number, instrument = 'XAUUSD'): TradePosition => ({ id, side, instrument, volume, openPrice: 3500, createdAt });

describe('Exness executor decisions', () => {
  it('puts the stop and target on the right side of the price', () => {
    expect(protectionPrices('BUY', 3500.123, 15, 10, 2)).toEqual({ stopLoss: 3485.12, takeProfit: 3510.12 });
    expect(protectionPrices('SELL', 60000, 270, 180, 2)).toEqual({ stopLoss: 60270, takeProfit: 59820 });
  });

  it('plans one leg when the lot cannot be split, two when it can', () => {
    expect(planLegs(0.01, 0, 10, 15)).toEqual([{ key: 'A', lots: 0.01, tp: 10 }]);
    expect(planLegs(0.02, 0.02, 10, 15).map((l) => [l.key, l.tp])).toEqual([['A', 10], ['B', 15]]);
  });

  it('sends legs one at a time and never resends one that Exness accepted', () => {
    const st = state(planLegs(0.02, 0.02, 10, 15));
    expect(nextLegToSend(st)?.key).toBe('A');
    st.legs[0]!.op = '77';
    expect(nextLegToSend(st)).toBeNull(); // A accepted, not yet a position
    st.legs[0]!.pos = 'p1';
    expect(nextLegToSend(st)?.key).toBe('B');
    st.legs[1]!.failed = 'TRADING_RULE_INSUFFICIENT_MARGIN';
    expect(nextLegToSend(st)).toBeNull();
  });

  it('finds the new position and never a tracked, older or different one', () => {
    const want = { instrument: 'XAUUSD', side: 'BUY' as const, lots: 0.02, since: 1_000_000 };
    const list = [pos('old', 'buy', 0.02, 900_000), pos('mine', 'buy', 0.02, 1_002_000), pos('other-size', 'buy', 0.05, 1_002_000), pos('other-side', 'sell', 0.02, 1_002_000), pos('btc', 'buy', 0.02, 1_002_000, 'BTCUSD')];
    expect(matchNewPosition(list, want, new Set())?.id).toBe('mine');
    expect(matchNewPosition(list, want, new Set(['mine']))).toBeNull();
  });

  it('reports the order as working, open, closed or failed', () => {
    const st = state(planLegs(0.02, 0.02, 10, 15));
    expect(orderOutcome(st)).toBe('WORKING');
    st.legs[0]!.op = '1'; st.legs[0]!.pos = 'a';
    expect(orderOutcome(st)).toBe('OPEN'); // A is open while B is still to be sent
    st.legs[1]!.failed = 'rejected';
    expect(orderOutcome(st)).toBe('OPEN');
    st.legs[0]!.closed = true;
    expect(orderOutcome(st)).toBe('CLOSED');
    expect(orderOutcome(state([{ key: 'A', lots: 0.01, tp: 10, failed: 'no margin' }]))).toBe('FAILED');
  });

  it('arms break-even only when leg A is gone and leg B is still open, and only once', () => {
    const st = state([{ key: 'A', lots: 0.02, tp: 10, op: '1', pos: 'a' }, { key: 'B', lots: 0.02, tp: 15, op: '2', pos: 'b' }]);
    expect(shouldArmBreakEven(st)).toBe(false);
    st.legs[0]!.closed = true;
    expect(shouldArmBreakEven(st)).toBe(true);
    st.breakEven = 'armed';
    expect(shouldArmBreakEven(st)).toBe(false);
    expect(shouldArmBreakEven(state([{ key: 'A', lots: 0.01, tp: 10, pos: 'a', closed: true }]))).toBe(false);
  });

  it('prices a floating result at the side the trade would close on', () => {
    // Gold, 0.02 lot of 100 oz: a buy filled at 3500 closes at the bid.
    expect(legProfit('BUY', 3500, { bid: 3503, ask: 3503.25 }, 0.02, 100)).toBe(6);
    expect(legProfit('SELL', 3500, { bid: 3503, ask: 3503.25 }, 0.02, 100)).toBe(-6.5);
    // Bitcoin, 0.01 lot of 1 coin.
    expect(legProfit('BUY', 60000, { bid: 59800, ask: 59820 }, 0.01, 1)).toBe(-2);
  });

  it('ignores EA orders and broken state', () => {
    expect(parseBrokerState('{}')).toBeNull();
    expect(parseBrokerState('nonsense')).toBeNull();
    expect(parseBrokerState(JSON.stringify(state([])))?.via).toBe('EXNESS_API');
  });
});
