import { toAccess } from '@/lib/autotradeAccess';
import { prisma } from '@/lib/db/prisma';
import { isSymbolEnabled } from '@/lib/market/enabledSymbols';
import { DESK_SYMBOLS, toDeskSymbol, type DeskSymbol } from '@/lib/market/symbols';

/**
 * Auto trade (Exness accounts linked by key). A confirmed signal becomes one queued order per connected account that
 * opted in for that symbol and timeframe. Orders carry distances, not prices: the EA applies them
 * to its own broker's fill price, so the feed/broker price gap never matters. Each symbol is traded
 * by the EA attached to that symbol's chart; the server only hands an order to the matching chart.
 */

export const ORDER_TTL_MS = 120_000; // a signal older than this is not worth entering
export const ACTIVE_STATUSES = ['QUEUED', 'SENT', 'OPEN'] as const;

const r2 = (v: number) => Math.round(v * 100) / 100;

export async function queueAutoTrades(signal: { id: string; symbol?: string; timeframe: string; direction: string; entry: number; stopLoss: number; tp1: number; tp2: number }): Promise<number> {
  const symbol: DeskSymbol = toDeskSymbol(signal.symbol);
  const code = DESK_SYMBOLS[symbol].code;
  // A market the super admin switched off is never traded, whatever a member's auto trade settings say.
  if (!(await isSymbolEnabled(symbol))) return 0;
  // `timeframe` and `symbols` each hold one or several values ("M15", "XAU/USD,BTC/USD").
  const wanting = (await prisma.autoTradeSetting.findMany({ where: { mode: 'AUTO' } }))
    .filter((s) => {
      const tfs = s.timeframe.split(',');
      const tfOk = tfs.includes(signal.timeframe) || (symbol === 'XAU/USD' && signal.timeframe === 'M5') || (symbol === 'BTC/USD' && signal.timeframe === 'H1');
      return tfOk && s.symbols.split(',').includes(symbol);
    });
  // The super admin's grant decides: demo accounts need DEMO or LIVE, a real account needs LIVE and must be cleared.
  const owners = wanting.length ? await prisma.tradingAccount.findMany({ where: { id: { in: wanting.map((s) => s.accountId) }, broker: 'EXNESS_API' },
    select: { id: true, accountMode: true, liveExecutionEnabled: true, user: { select: { status: true, autoTradeAccess: true } } } }) : [];
  const cleared = new Set(owners.filter((a) => {
    const access = a.user.status === 'ACTIVE' ? toAccess(a.user.autoTradeAccess) : 'NONE';
    return a.accountMode === 'DEMO' ? access !== 'NONE' : access === 'LIVE' && a.liveExecutionEnabled;
  }).map((a) => a.id));
  const settings = wanting.filter((s) => cleared.has(s.accountId));
  // An order the EA never collected (MT5 closed) must not block the symbol forever.
  await prisma.autoTradeOrder.updateMany({ where: { status: 'QUEUED', expiresAt: { lt: new Date() } }, data: { status: 'EXPIRED', note: 'EA was offline, so the order was never collected.' } });
  await prisma.autoTradeOrder.updateMany({ where: { status: 'SENT', brokerJson: '{}', updatedAt: { lt: new Date(Date.now() - 90_000) } }, data: { status: 'FAILED', note: 'MT5 did not confirm the order.' } });
  let queued = 0;
  for (const s of settings) {
    // One trade at a time per symbol and timeframe on each account.
    const busy = await prisma.autoTradeOrder.count({ where: { accountId: s.accountId, symbol, timeframe: signal.timeframe, status: { in: [...ACTIVE_STATUSES] } } });
    if (busy) continue;
    await prisma.autoTradeOrder.create({
      data: {
        accountId: s.accountId, signalId: signal.id, symbol, timeframe: signal.timeframe, side: signal.direction,
        slDistance: r2(Math.abs(signal.entry - signal.stopLoss)), tp1Distance: r2(Math.abs(signal.tp1 - signal.entry)), tp2Distance: r2(Math.abs(signal.tp2 - signal.entry)),
        expiresAt: new Date(Date.now() + ORDER_TTL_MS),
      },
    }).then(() => { queued++; }).catch(() => undefined); // unique(accountId, signalId) makes a repeat harmless
  }
  console.info(`[AutoTrade] ${signal.direction} ${code} ${signal.timeframe} signal: ${settings.length} account(s) trade it, ${queued} order(s) queued`);
  return queued;
}

/** Split the trade in two legs (half closes at TP1, half runs to TP2) when the broker's minimum lot allows it. */
export function sizeOrder(input: { sizingMode: string; fixedLot: number; riskPct: number; balance: number; slDistance: number; contractSize: number; volumeMin: number; volumeStep: number; volumeMax: number }):
  { ok: true; lotsA: number; lotsB: number } | { ok: false; reason: string } {
  const step = input.volumeStep > 0 ? input.volumeStep : 0.01;
  const floor = (v: number) => Math.floor(v / step + 1e-9) * step;
  let total: number;
  if (input.sizingMode === 'RISK') {
    const riskMoney = (input.balance * input.riskPct) / 100;
    total = floor(riskMoney / (input.slDistance * input.contractSize));
    if (total < input.volumeMin) return { ok: false, reason: `Risk ${input.riskPct}% of ${input.balance.toFixed(0)} is too small for the minimum lot with a ${input.slDistance} stop. Trade skipped rather than over-risked.` };
  } else {
    total = Math.max(floor(input.fixedLot), input.volumeMin);
  }
  total = Math.min(total, input.volumeMax);
  const half = floor(total / 2);
  const fix = (v: number) => Math.round(v * 1000) / 1000;
  if (half >= input.volumeMin) return { ok: true, lotsA: fix(half), lotsB: fix(total - half) };
  return { ok: true, lotsA: fix(total), lotsB: 0 };
}
