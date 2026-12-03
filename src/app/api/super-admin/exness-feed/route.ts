import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db/prisma';
import { activeFeed } from '@/lib/market/deskFeed';
import { DEFAULT_EXNESS_GATEWAY, exnessRuntimeStatus, invalidateExnessConfig, normalizeGateway, parseExnessPrivateKey, testExness, type ExnessCredentials } from '@/lib/market/exnessFeed';
import { DESK_SYMBOL_IDS, DESK_SYMBOLS } from '@/lib/market/symbols';
import { writeAuditLog } from '@/lib/security/audit';
import { requirePermission } from '@/lib/security/auth';
import { decryptSecret, encryptSecret } from '@/lib/security/encryption';
import { getClientIp } from '@/lib/security/rateLimit';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';

/**
 * Super admin: connect a READ-ONLY Exness API key as the price feed.
 * The secret is stored encrypted and is never sent back, logged or audited; only the key's last four characters are shown.
 */

export const maxDuration = 60;

async function view() {
  const row = await prisma.exnessFeedConfig.findUnique({ where: { id: 'default' } });
  const feeds = await Promise.all(DESK_SYMBOL_IDS.map(async (symbol) => ({ symbol, code: DESK_SYMBOLS[symbol].code, feed: await activeFeed(symbol), instrument: symbol === 'XAU/USD' ? row?.goldInstrument || null : row?.btcInstrument || null })));
  return {
    configured: Boolean(row?.apiKey && row.encryptedSecret),
    enabled: Boolean(row?.enabled),
    keyLastFour: row?.apiKey ? row.apiKey.slice(-4) : '',
    accountId: row?.accountId ?? '',
    gatewayHost: row?.gatewayHost ?? DEFAULT_EXNESS_GATEWAY,
    lastTestStatus: row?.lastTestStatus ?? 'UNTESTED',
    lastTestDetail: row?.lastTestDetail ?? '',
    lastTestedAt: row?.lastTestedAt?.getTime() ?? null,
    feeds,
    runtime: exnessRuntimeStatus(),
  };
}

export async function GET(req: NextRequest) {
  const auth = await requirePermission(req, 'MANAGE_SYSTEM_SETTINGS');
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  return NextResponse.json(await view(), { headers: { 'Cache-Control': 'no-store' } });
}

const Body = z.object({
  // Left empty to keep the saved key and secret (for example to switch the feed on or off, or to re-test).
  apiKey: z.string().trim().max(200).optional(),
  secret: z.string().trim().max(4000).optional(),
  accountId: z.string().trim().regex(/^\d{3,20}$/, 'The account ID is the number of the trading account the key was created for.'),
  gatewayHost: z.string().trim().max(120).default(DEFAULT_EXNESS_GATEWAY),
  enabled: z.boolean(),
});

export async function PUT(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) return NextResponse.json({ error: 'CSRF origin check failed.' }, { status: 403 });
  const auth = await requirePermission(req, 'MANAGE_SYSTEM_SETTINGS');
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const body = await parseSafeJsonBody(req, 8192);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
  const parsed = Body.safeParse(body.data);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request.' }, { status: 400 });
  const input = parsed.data;
  const existing = await prisma.exnessFeedConfig.findUnique({ where: { id: 'default' } });

  const apiKey = input.apiKey || existing?.apiKey || '';
  let secret = input.secret || '';
  if (!secret && existing?.encryptedSecret) { try { secret = decryptSecret(existing.encryptedSecret); } catch { secret = ''; } }
  if (!apiKey || !secret) return NextResponse.json({ error: 'Enter the API key and the secret key.', ...(await view()) }, { status: 400 });

  let credentials: ExnessCredentials;
  let gateway: string;
  try {
    gateway = normalizeGateway(input.gatewayHost);
    credentials = { apiKey, privateKey: parseExnessPrivateKey(secret), accountId: input.accountId, gateway };
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Invalid key.', ...(await view()) }, { status: 400 });
  }

  // Prove the whole read path before the feed may be switched on.
  const report = await testExness(credentials);
  const detail = report.ok
    ? `Access point ${report.accessPoint}. ${report.instrumentCount} instruments. ${(report.samples ?? []).map((s) => `${s.instrument}: ${s.candles} candles, last ${s.lastClose}`).join('; ')}. Up to ${report.limits?.maxCandles ?? '?'} candles per request, ${report.limits?.rate}.`
    : `Failed at ${report.step}: ${report.error}`;
  const data = {
    apiKey, encryptedSecret: encryptSecret(secret).encryptedValue, accountId: input.accountId, gatewayHost: gateway,
    goldInstrument: report.instruments?.['XAU/USD'] ?? (report.ok ? '' : existing?.goldInstrument ?? ''),
    btcInstrument: report.instruments?.['BTC/USD'] ?? (report.ok ? '' : existing?.btcInstrument ?? ''),
    // A key that does not pass the test is saved (so it need not be typed again) but never switched on.
    enabled: report.ok && input.enabled,
    lastTestStatus: report.ok ? 'PASSED' : 'FAILED', lastTestDetail: detail.slice(0, 600), lastTestedAt: new Date(),
  };
  await prisma.exnessFeedConfig.upsert({ where: { id: 'default' }, update: data, create: { id: 'default', ...data } });
  invalidateExnessConfig();
  const actor = auth.actor.user;
  await writeAuditLog({ actorId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: 'SYSTEM_SETTINGS_UPDATED', targetType: 'SYSTEM_SETTING', targetId: 'exness-feed', ipAddress: getClientIp(req), metadata: { exnessFeed: data.enabled ? 'on' : 'off', test: data.lastTestStatus, accountId: input.accountId } }).catch(() => undefined);
  return NextResponse.json({ ...(await view()), report, error: report.ok ? undefined : `The test failed at "${report.step}": ${report.error}. The feed stays on Binance.` }, { status: report.ok ? 200 : 422 });
}

/** Remove the key entirely; the desk goes back to the Binance feed. */
export async function DELETE(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) return NextResponse.json({ error: 'CSRF origin check failed.' }, { status: 403 });
  const auth = await requirePermission(req, 'MANAGE_SYSTEM_SETTINGS');
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  await prisma.exnessFeedConfig.deleteMany({ where: { id: 'default' } });
  invalidateExnessConfig();
  const actor = auth.actor.user;
  await writeAuditLog({ actorId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: 'SYSTEM_SETTINGS_UPDATED', targetType: 'SYSTEM_SETTING', targetId: 'exness-feed', ipAddress: getClientIp(req), metadata: { exnessFeed: 'removed' } }).catch(() => undefined);
  return NextResponse.json(await view());
}
