/**
 * The decisions of the Exness auto trade executor, kept free of network and database so each can be tested.
 *
 * One desk order becomes one or two positions ("legs") at the broker: leg A closes at take profit 1,
 * leg B (when the lot can be split) runs to take profit 2. Both carry their stop and target at the
 * broker from the first moment, so they stay protected if this server is down. The only thing the
 * server adds later is moving leg B's stop to its entry once leg A has closed.
 */
import type { TradePosition } from './tradeClient';

export interface Leg {
  key: 'A' | 'B';
  lots: number;
  /** Target distance from the fill, in price. */
  tp: number;
  /** Operation id of the open request, once Exness has accepted it. */
  op?: string;
  /** Position id, once the position has been found in the account. */
  pos?: string;
  fill?: number;
  /** Stop and target re-set from the real fill price. */
  fixed?: boolean;
  closed?: boolean;
  /** Why this leg never opened. */
  failed?: string;
  /** Send attempts that got no answer (retried with the same idempotency key). */
  tries?: number;
  /** From the Exness deal history once the leg has closed (filled in by the Journal). */
  closePrice?: number;
  profit?: number;
  closedAt?: number;
}

export interface BrokerState {
  via: 'EXNESS_API';
  instrument: string;
  digits: number;
  /** Stop distance from the fill, in price. */
  sl: number;
  /** Units per lot (100 oz for gold, 1 coin for bitcoin), to turn a price move into money. */
  contract?: number;
  startedAt: number;
  legs: Leg[];
  /** 'armed' when leg A has just closed, 'done' once leg B's stop has been moved to entry (or that was refused). */
  breakEven?: 'armed' | 'done';
}

/** Floating result of one open leg in the account currency. A buy closes at the bid, a sell at the ask. */
export function legProfit(side: 'BUY' | 'SELL', fill: number, quote: { bid: number; ask: number }, lots: number, contract: number): number {
  const move = side === 'BUY' ? quote.bid - fill : fill - quote.ask;
  return Math.round(move * lots * contract * 100) / 100;
}

export function parseBrokerState(json: string | null | undefined): BrokerState | null {
  try {
    const v = JSON.parse(json || '{}') as Partial<BrokerState>;
    return v.via === 'EXNESS_API' && Array.isArray(v.legs) && typeof v.instrument === 'string' ? (v as BrokerState) : null;
  } catch { return null; }
}

export function planLegs(lotsA: number, lotsB: number, tp1: number, tp2: number): Leg[] {
  const legs: Leg[] = [];
  if (lotsA > 0) legs.push({ key: 'A', lots: lotsA, tp: tp1 });
  if (lotsB > 0) legs.push({ key: 'B', lots: lotsB, tp: tp2 });
  return legs;
}

const round = (value: number, digits: number) => { const f = 10 ** Math.max(0, Math.min(8, digits)); return Math.round(value * f) / f; };

/** Stop and target prices for a side, measured from a reference price (the quote before the fill, the fill after it). */
export function protectionPrices(side: 'BUY' | 'SELL', reference: number, slDistance: number, tpDistance: number, digits: number): { stopLoss: number; takeProfit: number } {
  const buy = side === 'BUY';
  return { stopLoss: round(buy ? reference - slDistance : reference + slDistance, digits), takeProfit: round(buy ? reference + tpDistance : reference - tpDistance, digits) };
}

/**
 * The position a confirmed open request created: same instrument, side and volume, opened after the request,
 * and not one this desk already tracks. Newest first, so an older manual trade of the same size is not taken.
 */
export function matchNewPosition(positions: readonly TradePosition[], want: { instrument: string; side: 'BUY' | 'SELL'; lots: number; since: number }, known: ReadonlySet<string>): TradePosition | null {
  const side = want.side === 'BUY' ? 'buy' : 'sell';
  const hits = positions.filter((p) => !known.has(p.id) && p.instrument === want.instrument && p.side === side && Math.abs(p.volume - want.lots) < 1e-6 && p.createdAt >= want.since - 15_000);
  return hits.sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
}

/** The next leg to send: legs go out one at a time, each only after the one before it has a position. */
export function nextLegToSend(state: BrokerState): Leg | null {
  for (const leg of state.legs) {
    if (leg.failed) continue;
    if (!leg.op && !leg.pos) return leg;
    if (leg.op && !leg.pos) return null; // still resolving the previous one
  }
  return null;
}

export type OrderOutcome = 'WORKING' | 'OPEN' | 'CLOSED' | 'FAILED';

export function orderOutcome(state: BrokerState): OrderOutcome {
  const settled = state.legs.every((l) => l.pos || l.failed);
  if (!settled) return state.legs.some((l) => l.pos && !l.closed) ? 'OPEN' : 'WORKING';
  const opened = state.legs.filter((l) => l.pos);
  if (!opened.length) return 'FAILED';
  return opened.every((l) => l.closed) ? 'CLOSED' : 'OPEN';
}

/** Leg A is gone and leg B is still open: time to protect leg B at its entry. */
export function shouldArmBreakEven(state: BrokerState): boolean {
  const a = state.legs.find((l) => l.key === 'A');
  const b = state.legs.find((l) => l.key === 'B');
  return !state.breakEven && Boolean(a?.pos && a.closed && b?.pos && !b.closed);
}
