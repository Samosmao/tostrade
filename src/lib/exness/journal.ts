/**
 * Pure parts of the trade journal: one row per position the desk opened, and the summary figures.
 * Kept free of network and database so they can be tested.
 */
import type { BrokerState } from './executorLogic';

export interface JournalRow {
  id: string;
  orderId: string;
  code: string;
  side: 'BUY' | 'SELL';
  lots: number;
  openTime: number;
  openPrice: number | null;
  closeTime: number | null;
  closePrice: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  profit: number | null;
  status: 'OPEN' | 'CLOSED';
  /** How it ended, read from the close price against the levels. */
  result: 'TP' | 'SL' | 'BE' | 'MANUAL' | null;
  test: boolean;
  leg: 'A' | 'B';
}

export function rowsForOrder(order: { id: string; code: string; side: string; createdAt: number; slDistance: number; tp1Distance: number; tp2Distance: number; test: boolean }, state: BrokerState): JournalRow[] {
  const side = order.side === 'SELL' ? 'SELL' : 'BUY';
  const sign = side === 'BUY' ? 1 : -1;
  const sl = state.sl || order.slDistance;
  return state.legs.filter((l) => l.pos).map((leg) => {
    const fill = leg.fill ?? null;
    const tpDist = leg.tp || (leg.key === 'A' ? order.tp1Distance : order.tp2Distance);
    const stopLoss = fill != null ? round(fill - sign * sl) : null;
    const takeProfit = fill != null ? round(fill + sign * tpDist) : null;
    const closed = Boolean(leg.closed);
    let result: JournalRow['result'] = null;
    if (closed && leg.closePrice != null && fill != null) {
      const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.6, sl * 0.08);
      if (takeProfit != null && (near(leg.closePrice, takeProfit) || sign * (leg.closePrice - takeProfit) > 0)) result = 'TP';
      else if (near(leg.closePrice, fill)) result = 'BE';
      else if (stopLoss != null && (near(leg.closePrice, stopLoss) || sign * (leg.closePrice - stopLoss) < 0)) result = 'SL';
      else result = 'MANUAL';
    }
    return {
      id: `${order.id}-${leg.key}`, orderId: order.id, code: order.code, side, lots: leg.lots,
      openTime: order.createdAt, openPrice: fill, closeTime: leg.closedAt ?? null, closePrice: leg.closePrice ?? null,
      stopLoss, takeProfit, profit: leg.profit ?? null, status: closed ? 'CLOSED' : 'OPEN', result, test: order.test, leg: leg.key,
    };
  });
}

const round = (v: number) => Math.round(v * 1000) / 1000;

/** Cambodia calendar day (UTC+7) of a time, as yyyy-mm-dd. */
export const cambodiaDay = (ms: number) => new Date(ms + 7 * 3_600_000).toISOString().slice(0, 10);

export function summarize(rows: JournalRow[], now = Date.now()) {
  const done = rows.filter((r) => r.status === 'CLOSED' && r.profit != null && !r.test);
  const wins = done.filter((r) => r.profit! > 0);
  const losses = done.filter((r) => r.profit! < 0);
  const gross = wins.reduce((n, r) => n + r.profit!, 0);
  const lost = losses.reduce((n, r) => n + r.profit!, 0);
  const today = cambodiaDay(now);
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return {
    closed: done.length,
    wins: wins.length,
    losses: losses.length,
    winRate: done.length ? Math.round((wins.length / done.length) * 100) : null,
    net: r2(gross + lost),
    today: r2(done.filter((r) => cambodiaDay(r.closeTime ?? r.openTime) === today).reduce((n, r) => n + r.profit!, 0)),
    profitFactor: lost < 0 ? r2(gross / -lost) : null,
    open: rows.filter((r) => r.status === 'OPEN').length,
    /** Closed legs whose result Exness has not returned yet. */
    pending: rows.filter((r) => r.status === 'CLOSED' && r.profit == null).length,
  };
}
