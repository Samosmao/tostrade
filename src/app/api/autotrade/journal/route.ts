import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { parseBrokerState } from '@/lib/exness/executorLogic';
import { TEST_SIGNAL_PREFIX } from '@/lib/exness/executor';
import { rowsForOrder, summarize, type JournalRow } from '@/lib/exness/journal';
import { EXNESS_API_BROKER } from '@/lib/exness/linkAccount';
import { closeDeals, normalizeGateway, parseExnessPrivateKey, type TradeCredentials } from '@/lib/exness/tradeClient';
import { DESK_SYMBOLS, toDeskSymbol } from '@/lib/market/symbols';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { decryptSecret } from '@/lib/security/encryption';

/**
 * The member's own auto trade history, one row per position the desk opened on their Exness account,
 * like the MT5 history tab. Close price and result come from Exness's deal history; they are fetched once
 * per closed position and saved with the order, so later views read them from the database.
 */

const root = globalThis as typeof globalThis & { tosJournalFetch?: Map<string, number> };
const lastFetch = (root.tosJournalFetch ??= new Map());

export async function GET(req: NextRequest) {
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  const days = Math.min(90, Math.max(1, Number(req.nextUrl.searchParams.get('days')) || 30));
  const since = new Date(Date.now() - days * 86_400_000);

  const accounts = await prisma.tradingAccount.findMany({ where: { userId: actor.user.id, broker: EXNESS_API_BROKER }, select: { id: true, accountNumber: true } });
  if (!accounts.length) return NextResponse.json({ linked: false, rows: [], summary: summarize([]) });
  const orders = await prisma.autoTradeOrder.findMany({
    where: { accountId: { in: accounts.map((a) => a.id) }, createdAt: { gte: since }, NOT: { brokerJson: '{}' } },
    orderBy: { createdAt: 'desc' }, take: 400,
  });

  // Fill in close price and result for positions that closed since the last look, from Exness's own history.
  const missing = orders.filter((o) => parseBrokerState(o.brokerJson)?.legs.some((l) => l.pos && l.closed && l.profit == null));
  for (const account of accounts) {
    const mine = missing.filter((o) => o.accountId === account.id);
    if (!mine.length || Date.now() - (lastFetch.get(account.id) ?? 0) < 60_000) continue;
    lastFetch.set(account.id, Date.now());
    const link = await prisma.exnessTradeLink.findFirst({ where: { userId: actor.user.id, tradingAccountId: account.id } });
    if (!link) continue;
    try {
      const c: TradeCredentials = { apiKey: link.apiKey, privateKey: parseExnessPrivateKey(decryptSecret(link.encryptedSecret)), accountId: link.exnessAccountId, gateway: normalizeGateway(link.gatewayHost) };
      const from = Math.min(...mine.map((o) => o.createdAt.getTime())) - 60_000;
      const deals = new Map((await closeDeals(c, from)).map((d) => [d.positionId, d]));
      for (const o of mine) {
        const state = parseBrokerState(o.brokerJson);
        if (!state) continue;
        let changed = false;
        for (const leg of state.legs) {
          const d = leg.pos && leg.closed && leg.profit == null ? deals.get(leg.pos) : undefined;
          if (!d) continue;
          leg.closePrice = d.price ?? undefined;
          leg.profit = d.profit != null ? Math.round((d.profit + (d.commission ?? 0)) * 100) / 100 : undefined;
          leg.closedAt = d.time || undefined;
          changed = true;
        }
        if (changed) {
          o.brokerJson = JSON.stringify(state);
          // Only the journal fields are written; the executor never changes a closed leg again.
          await prisma.autoTradeOrder.update({ where: { id: o.id }, data: { brokerJson: o.brokerJson } }).catch(() => null);
        }
      }
    } catch (err) {
      console.warn(`[Journal] history not read for account ${account.accountNumber}: ${err instanceof Error ? err.message.slice(0, 120) : 'error'}`);
    }
  }

  const rows: JournalRow[] = [];
  for (const o of orders) {
    const state = parseBrokerState(o.brokerJson);
    if (!state) continue;
    rows.push(...rowsForOrder({
      id: o.id, code: DESK_SYMBOLS[toDeskSymbol(o.symbol)].code, side: o.side, createdAt: o.createdAt.getTime(),
      slDistance: o.slDistance, tp1Distance: o.tp1Distance, tp2Distance: o.tp2Distance, test: o.signalId.startsWith(TEST_SIGNAL_PREFIX),
    }, state));
  }
  rows.sort((a, b) => (b.closeTime ?? b.openTime) - (a.closeTime ?? a.openTime));
  return NextResponse.json({ linked: true, days, rows, summary: summarize(rows) });
}
