import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { toAccess } from '@/lib/autotradeAccess';
import { prisma } from '@/lib/db/prisma';
import { attachTradingAccount } from '@/lib/exness/linkAccount';
import { DEFAULT_EXNESS_GATEWAY, ExnessError, accountDetails, normalizeGateway, parseExnessPrivateKey, tradeInstruments, tradeSnapshot, type TradeCredentials } from '@/lib/exness/tradeClient';
import { detectInstruments } from '@/lib/market/exnessFeed';
import { writeAuditLog } from '@/lib/security/audit';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { decryptSecret, encryptSecret } from '@/lib/security/encryption';
import { checkRateLimit, getClientIp } from '@/lib/security/rateLimit';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';

/**
 * A member links their own Exness account by API key, so auto trade can work without a PC, MT5 or the EA.
 * The secret is stored AES-256-GCM encrypted and is never sent back or logged; only the last four
 * characters of the key are shown. Linking reads the account; trades are placed only by the auto trade
 * executor, under the same permission, lot cap and daily loss limit as the EA path.
 */

const last4 = (key: string) => (key.length > 4 ? key.slice(-4) : key);

async function member(req: NextRequest) {
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return { error: NextResponse.json({ error: 'Sign in first.' }, { status: 401 }) } as const;
  const row = await prisma.user.findUnique({ where: { id: actor.user.id }, select: { id: true, email: true, role: true, autoTradeAccess: true } });
  if (!row) return { error: NextResponse.json({ error: 'Sign in first.' }, { status: 401 }) } as const;
  return { user: row, access: toAccess(row.autoTradeAccess) } as const;
}

async function credentials(link: { apiKey: string; encryptedSecret: string; exnessAccountId: string; gatewayHost: string }): Promise<TradeCredentials> {
  return { apiKey: link.apiKey, privateKey: parseExnessPrivateKey(decryptSecret(link.encryptedSecret)), accountId: link.exnessAccountId, gateway: normalizeGateway(link.gatewayHost) };
}

/** Reads the account with the given key. Nothing here places or changes an order. */
async function probe(c: TradeCredentials) {
  const details = await accountDetails(c);
  const [names, snapshot] = await Promise.all([tradeInstruments(c), tradeSnapshot(c)]);
  const instruments = detectInstruments(names);
  return { details, instruments, snapshot };
}

const explain = (err: unknown) => {
  if (err instanceof ExnessError) {
    if (err.status === 401) return 'Exness rejected the key or the signature. Check the API key and the secret, and that the key has not expired.';
    if (err.status === 403) return 'Exness refused this key for the account. Check the Trading scope and the Allowed IP (this server is 213.35.105.85).';
    if (err.status === 404) return 'Exness does not know this account number for this key.';
    return err.message.slice(0, 160);
  }
  return 'Could not check the key.';
};

async function view(userId: string, access: string, live: boolean) {
  const link = await prisma.exnessTradeLink.findUnique({ where: { userId } });
  if (!link) return { access, linked: false as const };
  // Links made before the executor existed have no trading account yet.
  if (!link.tradingAccountId) await attachTradingAccount(userId, link.exnessAccountId).catch(() => null);
  const base = { access, linked: true as const, keyLast4: last4(link.apiKey), accountId: link.exnessAccountId, accountName: link.accountName, currency: link.currency,
    instruments: { gold: link.goldInstrument || null, bitcoin: link.btcInstrument || null }, checkedAt: link.lastCheckedAt?.getTime() ?? null, error: link.lastError || null };
  if (!live) return { ...base, account: null };
  try {
    const snap = await tradeSnapshot(await credentials(link));
    await prisma.exnessTradeLink.update({ where: { userId }, data: { lastCheckedAt: new Date(), lastError: '' } });
    return { ...base, checkedAt: Date.now(), error: null, account: { balance: snap.balance, equity: snap.equity, usedMargin: snap.usedMargin, positions: snap.positions.length } };
  } catch (err) {
    const message = explain(err);
    await prisma.exnessTradeLink.update({ where: { userId }, data: { lastCheckedAt: new Date(), lastError: message } }).catch(() => undefined);
    return { ...base, checkedAt: Date.now(), error: message, account: null };
  }
}

export async function GET(req: NextRequest) {
  const m = await member(req);
  if ('error' in m) return m.error;
  // One live read per load is plenty; the card asks again only when the member taps Refresh.
  const live = new URL(req.url).searchParams.get('live') === '1' && checkRateLimit(getClientIp(req), 'MARKET_DATA').allowed;
  return NextResponse.json(await view(m.user.id, m.access, live), { headers: { 'Cache-Control': 'no-store' } });
}

const Connect = z.object({
  apiKey: z.string().trim().min(8).max(200),
  secret: z.string().trim().min(32).max(4000),
  accountId: z.string().trim().regex(/^\d{4,20}$/, 'The account number is digits only.'),
  gateway: z.string().trim().max(120).optional(),
});

export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) return NextResponse.json({ error: 'CSRF origin verification failed.' }, { status: 403 });
  const m = await member(req);
  if ('error' in m) return m.error;
  if (m.access === 'NONE') return NextResponse.json({ error: 'Auto trade is not enabled for your account. Ask the admin.' }, { status: 403 });
  const rl = checkRateLimit(getClientIp(req), 'AI_ANALYSIS');
  if (!rl.allowed) return NextResponse.json({ error: 'Too many attempts. Wait a moment and try again.' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } });
  const body = await parseSafeJsonBody(req, 8192);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
  const parsed = Connect.safeParse(body.data);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the key, the secret and the account number.' }, { status: 400 });
  const input = parsed.data;

  let c: TradeCredentials;
  try {
    c = { apiKey: input.apiKey, privateKey: parseExnessPrivateKey(input.secret), accountId: input.accountId, gateway: normalizeGateway(input.gateway || DEFAULT_EXNESS_GATEWAY) };
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message.slice(0, 200) : 'The secret key could not be read.' }, { status: 400 });
  }
  // An Exness account belongs to one member only.
  const taken = await prisma.exnessTradeLink.findFirst({ where: { exnessAccountId: input.accountId, userId: { not: m.user.id } }, select: { id: true } });
  if (taken) return NextResponse.json({ error: 'That Exness account is already linked to another member.' }, { status: 409 });

  // Test first, save only what works.
  let result: Awaited<ReturnType<typeof probe>>;
  try { result = await probe(c); } catch (err) {
    console.warn(`[ExnessTrade] link test failed for ${m.user.email}, account ${input.accountId}: ${explain(err)}`);
    return NextResponse.json({ error: explain(err) }, { status: 400 });
  }
  const data = {
    apiKey: input.apiKey, encryptedSecret: encryptSecret(input.secret).encryptedValue, exnessAccountId: input.accountId, gatewayHost: c.gateway,
    accountName: result.details.name.slice(0, 60), currency: result.details.currency.slice(0, 12),
    goldInstrument: result.instruments['XAU/USD'] ?? '', btcInstrument: result.instruments['BTC/USD'] ?? '', lastCheckedAt: new Date(), lastError: '',
  };
  await prisma.exnessTradeLink.upsert({ where: { userId: m.user.id }, update: data, create: { userId: m.user.id, ...data } });
  if (!(await attachTradingAccount(m.user.id, input.accountId))) {
    await prisma.exnessTradeLink.deleteMany({ where: { userId: m.user.id } });
    return NextResponse.json({ error: 'That Exness account is already linked to another member.' }, { status: 409 });
  }
  await writeAuditLog({ actorId: m.user.id, actorEmail: m.user.email, actorRole: m.user.role, action: 'EXNESS_TRADE_LINKED', targetType: 'USER', targetId: m.user.id, ipAddress: getClientIp(req),
    metadata: { accountId: input.accountId, keyLast4: last4(input.apiKey), accountName: data.accountName, gold: data.goldInstrument, bitcoin: data.btcInstrument } }).catch(() => undefined);
  // Shapes only, never values of the key: this line is what the trading step is built against.
  console.info(`[ExnessTrade] linked account ${input.accountId} for ${m.user.email}: "${data.accountName}" ${data.currency}, status ${result.details.status}, trade mode ${result.details.tradeMode}, execution ${result.details.executionMode}, instruments ${JSON.stringify(result.instruments)}, open positions ${result.snapshot.positions.length}, protection orders ${result.snapshot.protections.length}`);
  return NextResponse.json(await view(m.user.id, m.access, true));
}

export async function DELETE(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) return NextResponse.json({ error: 'CSRF origin verification failed.' }, { status: 403 });
  const m = await member(req);
  if ('error' in m) return m.error;
  const link = await prisma.exnessTradeLink.findUnique({ where: { userId: m.user.id }, select: { tradingAccountId: true } });
  if (link?.tradingAccountId) {
    // Removing the key while the desk still has trades open there would leave them unfollowed.
    const open = await prisma.autoTradeOrder.count({ where: { accountId: link.tradingAccountId, status: { in: ['SENT', 'OPEN'] } } });
    if (open) return NextResponse.json({ error: 'Auto trades are still open on this account. Press Stop all first, then unlink.' }, { status: 409 });
    await prisma.autoTradeSetting.updateMany({ where: { accountId: link.tradingAccountId }, data: { mode: 'OFF' } });
    await prisma.autoTradeOrder.updateMany({ where: { accountId: link.tradingAccountId, status: 'QUEUED' }, data: { status: 'EXPIRED', note: 'Account unlinked.' } });
    await prisma.tradingAccount.updateMany({ where: { id: link.tradingAccountId }, data: { isActive: false, liveExecutionEnabled: false } });
  }
  const removed = await prisma.exnessTradeLink.deleteMany({ where: { userId: m.user.id } });
  if (removed.count) await writeAuditLog({ actorId: m.user.id, actorEmail: m.user.email, actorRole: m.user.role, action: 'EXNESS_TRADE_UNLINKED', targetType: 'USER', targetId: m.user.id, ipAddress: getClientIp(req), metadata: {} }).catch(() => undefined);
  return NextResponse.json(await view(m.user.id, m.access, false));
}
