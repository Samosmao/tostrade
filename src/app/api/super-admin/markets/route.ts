import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getEnabledSymbols, setEnabledSymbols } from '@/lib/market/enabledSymbols';
import { DESK_SYMBOL_IDS, DESK_SYMBOLS, type DeskSymbol } from '@/lib/market/symbols';
import { writeAuditLog } from '@/lib/security/audit';
import { requirePermission } from '@/lib/security/auth';
import { getClientIp } from '@/lib/security/rateLimit';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';

/** Super admin: switch a market on or off for the whole site. */

const view = (enabled: DeskSymbol[]) => ({ markets: DESK_SYMBOL_IDS.map((symbol) => ({ symbol, code: DESK_SYMBOLS[symbol].code, name: DESK_SYMBOLS[symbol].name, enabled: enabled.includes(symbol) })) });

export async function GET(req: NextRequest) {
  const auth = await requirePermission(req, 'MANAGE_SYSTEM_SETTINGS');
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  return NextResponse.json(view(await getEnabledSymbols()), { headers: { 'Cache-Control': 'no-store' } });
}

const Body = z.object({ symbol: z.enum(['XAU/USD', 'BTC/USD']), enabled: z.boolean() });

export async function PUT(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) return NextResponse.json({ error: 'CSRF origin check failed.' }, { status: 403 });
  const auth = await requirePermission(req, 'MANAGE_SYSTEM_SETTINGS');
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const body = await parseSafeJsonBody(req, 1024);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
  const parsed = Body.safeParse(body.data);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  const { symbol, enabled } = parsed.data;
  const current = await getEnabledSymbols();
  const next = enabled ? [...new Set([...current, symbol])] : current.filter((s) => s !== symbol);
  if (!next.length) return NextResponse.json({ error: 'At least one market must stay on.', ...view(current) }, { status: 409 });
  const saved = await setEnabledSymbols(next);
  const actor = auth.actor.user;
  await writeAuditLog({ actorId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: 'SYSTEM_SETTINGS_UPDATED', targetType: 'SYSTEM_SETTING', targetId: 'default', ipAddress: getClientIp(req), metadata: { market: symbol, enabled } }).catch(() => undefined);
  return NextResponse.json(view(saved));
}
