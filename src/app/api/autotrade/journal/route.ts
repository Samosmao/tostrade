import { NextRequest, NextResponse } from 'next/server';
import { isCentAccount } from '@/lib/autotradeAccess';
import { prisma } from '@/lib/db/prisma';
import { parseBrokerState } from '@/lib/exness/executorLogic';
import { TEST_SIGNAL_PREFIX } from '@/lib/exness/executor';
import { cambodiaDay, rowsForOrder, summarize, type JournalRow } from '@/lib/exness/journal';
import { EXNESS_API_BROKER } from '@/lib/exness/linkAccount';
import { closeDeals, normalizeGateway, parseExnessPrivateKey, type TradeCredentials } from '@/lib/exness/tradeClient';
import { DESK_SYMBOLS, toDeskSymbol } from '@/lib/market/symbols';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { decryptSecret } from '@/lib/security/encryption';

/**
 * The member's own auto trade history, one row per position the desk opened on their Exness account,
 * like the MT5 history tab. Supports preset periods (1, 7, 30, 90), "all" (Total), and exact
 * calendar day selection (?day=YYYY-MM-DD in Cambodia UTC+7).
 */

const root = globalThis as typeof globalThis & { tosJournalFetch?: Map<string, number> };
const lastFetch = (root.tosJournalFetch ??= new Map());
const DAY_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

export async function GET(req: NextRequest) {
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });

  const dayParam = (req.nextUrl.searchParams.get('day') ?? '').trim();
  const daysParam = (req.nextUrl.searchParams.get('days') ?? '').trim().toLowerCase();
  const selectedDay = DAY_RE.test(dayParam) ? dayParam : null;
  const isAll = !selectedDay && daysParam === 'all';
  const days = selectedDay ? 1 : isAll ? 0 : Math.min(90, Math.max(1, Number(daysParam) || 30));

  const [accounts, exnessLink] = await Promise.all([
    prisma.tradingAccount.findMany({ where: { userId: actor.user.id, broker: EXNESS_API_BROKER }, select: { id: true, accountNumber: true } }),
    prisma.exnessTradeLink.findUnique({ where: { userId: actor.user.id }, select: { currency: true, goldInstrument: true } }),
  ]);
  const isCent = isCentAccount(exnessLink?.currency, exnessLink?.goldInstrument);
  const currency = exnessLink?.currency || 'USD';

  if (!accounts.length) {
    return NextResponse.json({ linked: false, isCent, currency, rows: [], summary: summarize([]), totalSummary: summarize([]) });
  }

  // Fetch all recent/history orders (up to 1500) so Total P/L is always exact alongside any selected day/period filter.
  const allOrders = await prisma.autoTradeOrder.findMany({
    where: { accountId: { in: accounts.map((a) => a.id) }, NOT: { brokerJson: '{}' } },
    orderBy: { createdAt: 'desc' },
    take: 1500,
  });

  // Fill in close price and result for positions that closed since the last look, from Exness's own history.
  const missing = allOrders.filter((o) => parseBrokerState(o.brokerJson)?.legs.some((l) => l.pos && l.closed && l.profit == null));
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
          await prisma.autoTradeOrder.update({ where: { id: o.id }, data: { brokerJson: o.brokerJson } }).catch(() => null);
        }
      }
    } catch (err) {
      console.warn(`[Journal] history not read for account ${account.accountNumber}: ${err instanceof Error ? err.message.slice(0, 120) : 'error'}`);
    }
  }

  const allRows: JournalRow[] = [];
  for (const o of allOrders) {
    const state = parseBrokerState(o.brokerJson);
    if (!state) continue;
    allRows.push(...rowsForOrder({
      id: o.id, code: DESK_SYMBOLS[toDeskSymbol(o.symbol)].code, side: o.side, createdAt: o.createdAt.getTime(),
      slDistance: o.slDistance, tp1Distance: o.tp1Distance, tp2Distance: o.tp2Distance, test: o.signalId.startsWith(TEST_SIGNAL_PREFIX),
    }, state));
  }
  allRows.sort((a, b) => (b.closeTime ?? b.openTime) - (a.closeTime ?? a.openTime));

  const nowMs = Date.now();
  const todayKey = cambodiaDay(nowMs);
  let filteredRows = allRows;
  if (selectedDay) {
    filteredRows = allRows.filter((r) => cambodiaDay(r.closeTime ?? r.openTime) === selectedDay);
  } else if (!isAll) {
    if (days === 1) {
      filteredRows = allRows.filter((r) => cambodiaDay(r.closeTime ?? r.openTime) === todayKey);
    } else {
      const cutoff = nowMs - days * 86_400_000;
      filteredRows = allRows.filter((r) => (r.closeTime ?? r.openTime) >= cutoff);
    }
  }

  return NextResponse.json({
    linked: true,
    isCent,
    currency,
    days: isAll ? 'all' : days,
    day: selectedDay,
    rows: filteredRows,
    summary: summarize(filteredRows, nowMs),
    totalSummary: summarize(allRows, nowMs),
  });
}
