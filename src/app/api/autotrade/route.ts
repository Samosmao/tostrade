import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { capLot, effectiveMaxLot, isCentAccount, mayTrade, toAccess, type AutoTradeAccess } from '@/lib/autotradeAccess';
import { TEST_SIGNAL_PREFIX } from '@/lib/exness/executor';
import { EXNESS_API_BROKER, activeTradingAccount } from '@/lib/exness/linkAccount';
import { getDeskDataset } from '@/lib/market/deskFeed';
import { prisma } from '@/lib/db/prisma';
import { getEnabledSymbols } from '@/lib/market/enabledSymbols';
import { DESK_SYMBOL_IDS, DESK_SYMBOLS, isDeskSymbol, ladderLevels, toDeskSymbol } from '@/lib/market/symbols';
import { writeAuditLog } from '@/lib/security/audit';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { getClientIp } from '@/lib/security/rateLimit';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';

/**
 * Web side of auto trade: connect an MT5 account, choose settings, stop everything.
 * Open only to members the super admin has granted access (demo, or demo and real).
 * Whether an account is demo or real is not typed here: the EA reports it from the terminal.
 */

interface Member { id: string; email: string; role: string; access: AutoTradeAccess; maxLot: number; dailyLossPct: number }

async function member(req: NextRequest): Promise<{ error: NextResponse } | { member: Member }> {
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return { error: NextResponse.json({ error: 'Sign in first.' }, { status: 401 }) };
  // Read the grant fresh: the admin may have changed it since this session started.
  const row = await prisma.user.findUnique({ where: { id: actor.user.id }, select: { id: true, email: true, role: true, autoTradeAccess: true, autoTradeMaxLot: true, autoTradeDailyLossPct: true } });
  if (!row) return { error: NextResponse.json({ error: 'Sign in first.' }, { status: 401 }) };
  return { member: { id: row.id, email: row.email, role: row.role, access: toAccess(row.autoTradeAccess), maxLot: row.autoTradeMaxLot, dailyLossPct: row.autoTradeDailyLossPct } };
}

type ChartStatus = { symbol?: string; bid?: number; ask?: number; spread?: number; positions?: number; profit?: number; at?: number };

/** The Exness account linked by key when there is one, otherwise the newest EA account. */
const latestAccount = (userId: string) => activeTradingAccount(userId);

async function view(m: Member) {
  const base = { access: m.access, limits: { maxLot: m.maxLot, dailyLossPct: m.dailyLossPct } };
  if (m.access === 'NONE') return { ...base, connected: false as const };
  const account = await latestAccount(m.id);
  if (!account) return { ...base, connected: false as const };
  const [setting, orders, exnessLink] = await Promise.all([
    prisma.autoTradeSetting.upsert({ where: { accountId: account.id }, update: {}, create: { accountId: account.id } }),
    prisma.autoTradeOrder.findMany({ where: { accountId: account.id }, orderBy: { createdAt: 'desc' }, take: 15 }),
    prisma.exnessTradeLink.findUnique({ where: { userId: m.id }, select: { currency: true, goldInstrument: true } }),
  ]);
  const isCent = isCentAccount(exnessLink?.currency, exnessLink?.goldInstrument);
  const maxLot = effectiveMaxLot(m.maxLot, isCent);
  let status: { balance?: number; equity?: number; positions?: number; profit?: number; haltedToday?: boolean; dayLossPct?: number; waiting?: string; live?: unknown[]; charts?: Record<string, ChartStatus> } = {};
  try { status = JSON.parse(setting.lastStatusJson) as typeof status; } catch { /* empty */ }
  const now = Date.now();
  // One EA per chart: report each desk symbol's chart separately so a missing bitcoin EA is visible.
  const enabled = await getEnabledSymbols();
  const charts = enabled.map((id) => {
    const c = status.charts?.[id];
    return { symbol: id, code: DESK_SYMBOLS[id].code, brokerSymbol: c?.symbol ?? null, online: Boolean(c?.at && now - c.at < 20_000), spread: c?.spread ?? null, positions: c?.positions ?? 0 };
  });
  const riskAccepted = Boolean(setting.riskAcceptedAt);
  const gate = mayTrade(m.access, account.accountMode, riskAccepted);
  return {
    ...base,
    limits: { maxLot, dailyLossPct: m.dailyLossPct },
    connected: true as const,
    account: { accountNumber: account.accountNumber, serverName: account.serverName, currency: exnessLink?.currency || 'USD', isCent },
    /** EA: MT5 with the GoldVision EA. EXNESS_API: the account linked by key, traded by the server. */
    via: account.broker === EXNESS_API_BROKER ? ('EXNESS_API' as const) : ('EA' as const),
    // The member's own account and their own click: allowed once the admin has cleared them for real accounts.
    canTest: account.broker === EXNESS_API_BROKER && m.access === 'LIVE',
    waiting: status.waiting || null,
    /** Open positions of this desk with their floating result (Exness by key only; refreshed every few seconds while the account is reachable). */
    live: setting.lastSeenAt && now - setting.lastSeenAt.getTime() < 30_000 && Array.isArray(status.live) ? status.live : [],
    /** As last reported by the EA; DEMO until a terminal has connected. */
    accountMode: account.accountMode,
    riskAccepted,
    /** Why no new trade is being sent, when the member is not cleared for this account. */
    blocked: gate.ok ? null : gate.reason,
    haltedToday: Boolean(status.haltedToday),
    dayLossPct: status.dayLossPct ?? null,
    online: Boolean(setting.lastSeenAt && now - setting.lastSeenAt.getTime() < 20_000),
    lastSeenAt: setting.lastSeenAt?.getTime() ?? null,
    status: { balance: status.balance, equity: status.equity, positions: status.positions, profit: status.profit },
    charts,
    /** Markets the super admin has on; the card offers only these. */
    markets: enabled.map((id) => ({ symbol: id, code: DESK_SYMBOLS[id].code })),
    setting: {
      mode: setting.mode, symbols: setting.symbols.split(',').filter(isDeskSymbol), timeframes: setting.timeframe.split(',').filter(Boolean),
      sizingMode: setting.sizingMode, fixedLot: setting.fixedLot, btcFixedLot: setting.btcFixedLot, riskPct: setting.riskPct, maxSpread: setting.maxSpread, btcMaxSpread: setting.btcMaxSpread,
      targetMode: setting.targetMode, fixedTp: setting.fixedTp, fixedSl: setting.fixedSl, closing: setting.closeAllRequested,
    },
    orders: orders.map((o) => ({ id: o.id, code: DESK_SYMBOLS[toDeskSymbol(o.symbol)].code, side: o.side, timeframe: o.timeframe, status: o.status, lots: o.lotsA + o.lotsB, fillPrice: o.fillPrice, note: o.note, createdAt: o.createdAt.getTime() })),
  };
}

export async function GET(req: NextRequest) {
  const a = await member(req);
  if ('error' in a) return a.error;
  return NextResponse.json(await view(a.member));
}

const Action = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('save'),
    mode: z.enum(['OFF', 'AUTO']),
    symbols: z.array(z.enum(['XAU/USD', 'BTC/USD'])).min(1, 'Pick at least one market.').max(2).default(['XAU/USD']),
    timeframes: z.array(z.enum(['M1', 'M5', 'M15', 'M30', 'H1', 'H4'])).min(1, 'Pick at least one timeframe.').max(6),
    sizingMode: z.enum(['FIXED', 'RISK']),
    fixedLot: z.number().min(0.01).max(100),
    btcFixedLot: z.number().min(0.01).max(100).default(0.01),
    riskPct: z.number().min(0.1).max(3),
    maxSpread: z.number().min(0.05).max(5),
    btcMaxSpread: z.number().min(1).max(500).default(40),
    targetMode: z.enum(['SIGNAL', 'FIXED']),
    fixedTp: z.number().min(1).max(100),
    fixedSl: z.number().min(1).max(100),
  }),
  z.object({ action: z.literal('stop') }),
  /** Exness-by-key account, member cleared for real accounts: one smallest-lot market order through the whole path, to see it work. */
  z.object({ action: z.literal('testTrade'), symbol: z.enum(['XAU/USD', 'BTC/USD']).default('BTC/USD'), side: z.enum(['BUY', 'SELL']).default('BUY') }),
  /** The member's own yes to real money. Meaningful only with the super admin's "demo and real" grant. */
  z.object({ action: z.literal('acceptRisk'), accept: z.literal(true) }),
]);

export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) return NextResponse.json({ error: 'CSRF origin verification failed.' }, { status: 403 });
  const a = await member(req);
  if ('error' in a) return a.error;
  const m = a.member;
  const body = await parseSafeJsonBody(req, 4096);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
  const parsed = Action.safeParse(body.data);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request.' }, { status: 400 });
  const input = parsed.data;
  const userId = m.id;
  let credentials: { token: string; secret: string } | null = null;

  // Stop always works, even after access was taken away: a member must be able to close what is open.
  if (m.access === 'NONE' && input.action !== 'stop') return NextResponse.json({ error: 'Auto trade is not enabled for your account. Ask the admin.' }, { status: 403 });

  {
    const account = await latestAccount(userId);
    if (!account) return NextResponse.json({ error: 'Link your Exness account first (Settings, Exness account).' }, { status: 400 });
    if (input.action === 'save') {
      const timeframe = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4'].filter((tf) => (input.timeframes as string[]).includes(tf)).join(',');
      const symbols = DESK_SYMBOL_IDS.filter((id) => (input.symbols as string[]).includes(id)).join(',');
      // The admin's cap is applied here and again when the order is sized (scaled 100x on Cent accounts for equal real-money risk).
      const linkMeta = await prisma.exnessTradeLink.findUnique({ where: { userId }, select: { currency: true, goldInstrument: true } });
      const effMax = effectiveMaxLot(m.maxLot, isCentAccount(linkMeta?.currency, linkMeta?.goldInstrument));
      const data = { mode: input.mode, symbols, timeframe, sizingMode: input.sizingMode, fixedLot: capLot(input.fixedLot, effMax), btcFixedLot: capLot(input.btcFixedLot, effMax), riskPct: input.riskPct, maxSpread: input.maxSpread, btcMaxSpread: input.btcMaxSpread, targetMode: input.targetMode, fixedTp: input.fixedTp, fixedSl: input.fixedSl };
      await prisma.autoTradeSetting.upsert({ where: { accountId: account.id }, update: data, create: { accountId: account.id, ...data } });
    } else if (input.action === 'testTrade') {
      if (account.broker !== EXNESS_API_BROKER) return NextResponse.json({ error: 'The test trade works on an Exness account linked by key.' }, { status: 403 });
      const setting = await prisma.autoTradeSetting.upsert({ where: { accountId: account.id }, update: {}, create: { accountId: account.id } });
      const gate = mayTrade(m.access, 'LIVE', Boolean(setting.riskAcceptedAt));
      if (!gate.ok) return NextResponse.json({ error: gate.reason }, { status: 403 });
      if (setting.closeAllRequested) return NextResponse.json({ error: 'Stop all is still closing trades. Try again in a moment.' }, { status: 409 });
      const busy = await prisma.autoTradeOrder.count({ where: { accountId: account.id, timeframe: 'TEST', status: { in: ['QUEUED', 'SENT', 'OPEN'] } } });
      if (busy) return NextResponse.json({ error: 'A test trade is already open or on its way. Close it first (Stop all).' }, { status: 409 });
      // Distances come from the market's own ladder, measured at the live Exness price.
      const price = await getDeskDataset({ symbol: input.symbol, timeframe: 'M1', limit: 30, source: 'exness' }).then((d) => (d.isStale ? null : d.quote.price)).catch(() => null);
      if (!price || !(price > 0)) return NextResponse.json({ error: `No live Exness price for ${DESK_SYMBOLS[input.symbol].code} right now (market closed, or the Exness price feed is off).` }, { status: 409 });
      const lv = ladderLevels(input.symbol, input.side, price);
      const r2 = (v: number) => Math.round(v * 100) / 100;
      await prisma.autoTradeOrder.create({ data: { accountId: account.id, signalId: `${TEST_SIGNAL_PREFIX}${Date.now()}`, symbol: input.symbol, timeframe: 'TEST', side: input.side,
        slDistance: r2(Math.abs(price - lv.stopLoss)), tp1Distance: r2(Math.abs(lv.tp1 - price)), tp2Distance: r2(Math.abs(lv.tp2 - price)), expiresAt: new Date(Date.now() + 120_000) } });
      await writeAuditLog({ actorId: m.id, actorEmail: m.email, actorRole: m.role, action: 'AUTO_TRADE_TEST_ORDER', targetType: 'TRADING_ACCOUNT', targetId: account.id, ipAddress: getClientIp(req), metadata: { symbol: input.symbol, side: input.side, accountNumber: account.accountNumber } }).catch(() => undefined);
      console.info(`[ExnessTrade] ${account.accountNumber} (${m.email}): test ${input.side} ${DESK_SYMBOLS[input.symbol].code} queued by the member`);
    } else if (input.action === 'acceptRisk') {
      if (m.access !== 'LIVE') return NextResponse.json({ error: 'Real accounts are not enabled for you. Ask the admin.' }, { status: 403 });
      await prisma.autoTradeSetting.upsert({ where: { accountId: account.id }, update: { riskAcceptedAt: new Date() }, create: { accountId: account.id, riskAcceptedAt: new Date() } });
      await writeAuditLog({ actorId: m.id, actorEmail: m.email, actorRole: m.role, action: 'AUTO_TRADE_REAL_RISK_ACCEPTED', targetType: 'TRADING_ACCOUNT', targetId: account.id, ipAddress: getClientIp(req), metadata: { accountNumber: account.accountNumber, serverName: account.serverName } }).catch(() => undefined);
    } else {
      // Stop: no new trades, cancel what is waiting, and tell every EA to close what is open.
      await prisma.autoTradeSetting.upsert({ where: { accountId: account.id }, update: { mode: 'OFF', closeAllRequested: true }, create: { accountId: account.id, mode: 'OFF', closeAllRequested: true } });
      await prisma.autoTradeOrder.updateMany({ where: { accountId: account.id, status: 'QUEUED' }, data: { status: 'EXPIRED', note: 'Cancelled by Stop.' } });
    }
  }
  // After a stop by a member whose access is gone, still show them their account so they can watch it close.
  const shown = m.access === 'NONE' && input.action === 'stop' ? { ...m, access: 'DEMO' as const } : m;
  return NextResponse.json({ ...(await view(shown)), access: m.access, credentials });
}
