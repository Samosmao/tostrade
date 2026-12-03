import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db/prisma';
import { TEST_SIGNAL_PREFIX } from '@/lib/exness/executor';
import { legProfit, parseBrokerState } from '@/lib/exness/executorLogic';
import { EXNESS_API_BROKER } from '@/lib/exness/linkAccount';
import { closePosition, normalizeGateway, parseExnessPrivateKey, type TradeCredentials } from '@/lib/exness/tradeClient';
import { getDeskDataset } from '@/lib/market/deskFeed';
import { DESK_SYMBOLS, toDeskSymbol, type DeskSymbol } from '@/lib/market/symbols';
import { writeAuditLog } from '@/lib/security/audit';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { decryptSecret } from '@/lib/security/encryption';
import { getClientIp } from '@/lib/security/rateLimit';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';

/**
 * The member's open auto trade positions, priced now, and a direct close.
 * GET is cheap on purpose (the Journal asks every second): open orders from the database and the Exness quote the
 * server already streams; no call to the broker. POST closes at the broker straight away instead of waiting for the
 * executor's next pass. Only positions this desk opened on the member's own linked account can be closed here.
 */

interface OpenLeg { id: string; orderId: string; pos: string; accountId: string; code: string; symbol: DeskSymbol; side: 'BUY' | 'SELL'; lots: number; entry: number | null; contract: number | null; openTime: number; test: boolean }

async function openLegs(userId: string): Promise<OpenLeg[]> {
  const accounts = await prisma.tradingAccount.findMany({ where: { userId, broker: EXNESS_API_BROKER }, select: { id: true } });
  if (!accounts.length) return [];
  const orders = await prisma.autoTradeOrder.findMany({ where: { accountId: { in: accounts.map((a) => a.id) }, status: { in: ['SENT', 'OPEN'] } }, orderBy: { createdAt: 'asc' } });
  const out: OpenLeg[] = [];
  for (const o of orders) {
    const st = parseBrokerState(o.brokerJson);
    if (!st) continue;
    const symbol = toDeskSymbol(o.symbol);
    for (const leg of st.legs) {
      if (!leg.pos || leg.closed) continue;
      out.push({ id: `${o.id}-${leg.key}`, orderId: o.id, pos: leg.pos, accountId: o.accountId, code: DESK_SYMBOLS[symbol].code, symbol, side: o.side === 'SELL' ? 'SELL' : 'BUY', lots: leg.lots, entry: leg.fill ?? null, contract: st.contract ?? null, openTime: o.createdAt.getTime(), test: o.signalId.startsWith(TEST_SIGNAL_PREFIX) });
    }
  }
  return out;
}

async function quoteOf(symbol: DeskSymbol): Promise<{ bid: number; ask: number } | null> {
  try {
    const data = await getDeskDataset({ symbol, timeframe: 'M1', limit: 30, source: 'exness' });
    const q = data.quote, bid = q.bid ?? q.price, ask = q.ask ?? q.price;
    return !data.isStale && Number.isFinite(bid) && Number.isFinite(ask) && bid > 0 && ask >= bid ? { bid, ask } : null;
  } catch { return null; }
}

export async function GET(req: NextRequest) {
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  const legs = await openLegs(actor.user.id);
  // Stop and target as the broker holds them: the executor refreshes these every few seconds.
  const settings = legs.length ? await prisma.autoTradeSetting.findMany({ where: { accountId: { in: [...new Set(legs.map((l) => l.accountId))] } }, select: { lastStatusJson: true } }) : [];
  const levels = new Map<string, { stopLoss: number | null; takeProfit: number | null }>();
  for (const s of settings) {
    try { for (const x of (JSON.parse(s.lastStatusJson) as { live?: Array<{ id: string; stopLoss: number | null; takeProfit: number | null }> }).live ?? []) levels.set(x.id, { stopLoss: x.stopLoss, takeProfit: x.takeProfit }); } catch { /* none */ }
  }
  const quotes = new Map<DeskSymbol, { bid: number; ask: number } | null>();
  const positions = [];
  for (const l of legs) {
    if (!quotes.has(l.symbol)) quotes.set(l.symbol, await quoteOf(l.symbol));
    const q = quotes.get(l.symbol) ?? null;
    positions.push({
      id: l.id, code: l.code, side: l.side, lots: l.lots, entry: l.entry, openTime: l.openTime, test: l.test,
      price: q ? (l.side === 'BUY' ? q.bid : q.ask) : null,
      profit: q && l.entry && l.contract ? legProfit(l.side, l.entry, q, l.lots, l.contract) : null,
      stopLoss: levels.get(l.id)?.stopLoss ?? null, takeProfit: levels.get(l.id)?.takeProfit ?? null,
    });
  }
  const priced = positions.filter((p) => p.profit != null);
  return NextResponse.json({ positions, total: priced.length ? Math.round(priced.reduce((n, p) => n + (p.profit ?? 0), 0) * 100) / 100 : null, at: Date.now() }, { headers: { 'Cache-Control': 'no-store' } });
}

const Body = z.object({ id: z.string().min(3).max(80) });

export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) return NextResponse.json({ error: 'CSRF origin verification failed.' }, { status: 403 });
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  const body = await parseSafeJsonBody(req, 1024);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
  const parsed = Body.safeParse(body.data);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });

  // The list is rebuilt from the member's own orders, so an id from anywhere else matches nothing.
  const legs = await openLegs(actor.user.id);
  const targets = parsed.data.id === 'all' ? legs : legs.filter((l) => l.id === parsed.data.id);
  if (!targets.length) return NextResponse.json({ error: 'That position is no longer open.' }, { status: 404 });

  const links = new Map<string, TradeCredentials | null>();
  const closed: string[] = [], failed: string[] = [];
  // The key changes every 30 s: a repeated tap inside that window is the same request to the broker, not a second one.
  const bucket = Math.floor(Date.now() / 30_000);
  await Promise.all(targets.map(async (l) => {
    if (!links.has(l.accountId)) {
      const link = await prisma.exnessTradeLink.findFirst({ where: { userId: actor.user.id, tradingAccountId: l.accountId } });
      links.set(l.accountId, link ? { apiKey: link.apiKey, privateKey: parseExnessPrivateKey(decryptSecret(link.encryptedSecret)), accountId: link.exnessAccountId, gateway: normalizeGateway(link.gatewayHost) } : null);
    }
    const c = links.get(l.accountId);
    if (!c) { failed.push(l.id); return; }
    try { await closePosition(c, l.pos, `tos-close-${l.id}-${bucket}`); closed.push(l.id); } catch (err) {
      failed.push(l.id);
      console.warn(`[ExnessTrade] manual close of ${l.code} position ${l.pos} failed: ${err instanceof Error ? err.message.slice(0, 160) : 'error'}`);
    }
  }));
  if (closed.length) console.info(`[ExnessTrade] ${actor.user.email}: closed by hand ${closed.length} position(s) from the Journal`);
  await writeAuditLog({ actorId: actor.user.id, actorEmail: actor.user.email, actorRole: actor.user.role, action: 'SYSTEM_SETTINGS_UPDATED', targetType: 'AUTO_TRADE', targetId: 'manual-close', ipAddress: getClientIp(req), metadata: { closed, failed } }).catch(() => undefined);
  if (!closed.length) return NextResponse.json({ error: 'Exness did not accept the close. Try again, or close it in the Exness app.' }, { status: 502 });
  return NextResponse.json({ ok: true, closed, failed });
}
