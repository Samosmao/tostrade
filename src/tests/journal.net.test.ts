import { describe, expect, it } from 'vitest';
import { rowsForOrder, summarize } from '@/lib/exness/journal';
import type { BrokerState } from '@/lib/exness/executorLogic';

const order = { id: 'o1', code: 'XAUUSD', side: 'BUY', createdAt: Date.UTC(2026, 10, 23, 3, 2), slDistance: 10.5, tp1Distance: 7, tp2Distance: 10.5, test: false };
const state = (leg: Partial<BrokerState['legs'][number]>): BrokerState => ({ via: 'EXNESS_API', instrument: 'XAUUSD', digits: 3, sl: 10.5, startedAt: 0, legs: [{ key: 'A', lots: 0.01, tp: 7, pos: '1', fill: 3591.958, ...leg }] });

describe('trade journal', () => {
  it('a buy closed at its target is a TP with the Exness result', () => {
    const [r] = rowsForOrder(order, state({ closed: true, closePrice: 3598.958, profit: 7, closedAt: order.createdAt + 450_000 }));
    expect(r).toMatchObject({ status: 'CLOSED', result: 'TP', profit: 7, stopLoss: 3581.458, takeProfit: 3598.958 });
  });

  it('a buy closed at its stop is an SL; at entry it is BE; elsewhere it was closed by hand', () => {
    expect(rowsForOrder(order, state({ closed: true, closePrice: 3581.4, profit: -10.56 }))[0]!.result).toBe('SL');
    expect(rowsForOrder(order, state({ closed: true, closePrice: 3592.0, profit: 0.04 }))[0]!.result).toBe('BE');
    expect(rowsForOrder(order, state({ closed: true, closePrice: 3595, profit: 3.04 }))[0]!.result).toBe('MANUAL');
  });

  it('a sell mirrors the levels', () => {
    const [r] = rowsForOrder({ ...order, side: 'SELL' }, state({ fill: 3600, closed: true, closePrice: 3593, profit: 7 }));
    expect(r).toMatchObject({ stopLoss: 3610.5, takeProfit: 3593, result: 'TP' });
  });

  it('summary counts closed real trades, skips tests and open ones', () => {
    const now = order.createdAt + 3_600_000;
    const rows = [
      ...rowsForOrder(order, state({ closed: true, closePrice: 3598.958, profit: 7, closedAt: now - 1000 })),
      ...rowsForOrder({ ...order, id: 'o2' }, state({ closed: true, closePrice: 3581.4, profit: -10.5, closedAt: now - 1000 })),
      ...rowsForOrder({ ...order, id: 'o3', test: true }, state({ closed: true, closePrice: 3598.958, profit: 7 })),
      ...rowsForOrder({ ...order, id: 'o4' }, state({})),
    ];
    expect(summarize(rows, now)).toMatchObject({ closed: 2, wins: 1, losses: 1, winRate: 50, net: -3.5, today: -3.5, open: 1, pending: 0 });
  });
});
