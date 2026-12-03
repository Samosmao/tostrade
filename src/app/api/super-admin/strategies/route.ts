import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { DESK_SYMBOL_IDS, DESK_SYMBOLS } from '@/lib/market/symbols';
import { writeAuditLog } from '@/lib/security/audit';
import { requirePermission } from '@/lib/security/auth';
import { getClientIp } from '@/lib/security/rateLimit';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';
import { SCAN_STRATEGIES, getStrategySelections, setStrategySelection, suggestedMinAgree } from '@/lib/signals/strategySelection';

/** Super admin: choose which strategies the scanner runs on each market and how many must agree. */

async function view() {
  const selections = await getStrategySelections();
  return {
    strategies: SCAN_STRATEGIES.map((s) => ({ id: s.id, name: s.name, description: s.description })),
    markets: DESK_SYMBOL_IDS.map((symbol) => ({ symbol, code: DESK_SYMBOLS[symbol].code, ids: selections[symbol].ids, minAgree: selections[symbol].minAgree, regimeMode: selections[symbol].regimeMode, htfCheck: selections[symbol].htfCheck, smc: selections[symbol].smc, delta: selections[symbol].delta, aiExit: selections[symbol].aiExit })),
  };
}

export async function GET(req: NextRequest) {
  const auth = await requirePermission(req, 'MANAGE_SYSTEM_SETTINGS');
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  return NextResponse.json(await view(), { headers: { 'Cache-Control': 'no-store' } });
}

const Body = z.object({
  symbol: z.enum(['XAU/USD', 'BTC/USD']),
  ids: z.array(z.string().max(64)).min(1, 'Tick at least one strategy.').max(32),
  minAgree: z.number().int().min(1).max(32).optional(),
  regimeMode: z.enum(['ALL', 'NOT_RANGING', 'TRENDING_ONLY']).optional(),
  htfCheck: z.boolean().optional(),
  smc: z.boolean().optional(),
  delta: z.boolean().optional(),
  aiExit: z.boolean().optional(),
});

export async function PUT(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) return NextResponse.json({ error: 'CSRF origin check failed.' }, { status: 403 });
  const auth = await requirePermission(req, 'MANAGE_SYSTEM_SETTINGS');
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const body = await parseSafeJsonBody(req, 4096);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
  const parsed = Body.safeParse(body.data);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request.' }, { status: 400 });
  const known = new Set(SCAN_STRATEGIES.map((s) => s.id));
  const ids = parsed.data.ids.filter((id) => known.has(id));
  if (!ids.length) return NextResponse.json({ error: 'Tick at least one strategy.' }, { status: 400 });
  const minAgree = Math.min(parsed.data.minAgree ?? suggestedMinAgree(ids.length), ids.length);
  const regimeMode = parsed.data.regimeMode ?? (await getStrategySelections())[parsed.data.symbol].regimeMode;
  const htfCheck = parsed.data.htfCheck ?? (await getStrategySelections())[parsed.data.symbol].htfCheck;
  const before = (await getStrategySelections())[parsed.data.symbol];
  const smc = parsed.data.smc ?? before.smc, delta = parsed.data.delta ?? before.delta, aiExit = parsed.data.aiExit ?? before.aiExit;
  await setStrategySelection(parsed.data.symbol, { ids, minAgree, regimeMode, htfCheck, smc, delta, aiExit });
  const actor = auth.actor.user;
  await writeAuditLog({ actorId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: 'SYSTEM_SETTINGS_UPDATED', targetType: 'SYSTEM_SETTING', targetId: 'strategies', ipAddress: getClientIp(req), metadata: { market: parsed.data.symbol, strategies: ids, minAgree, regimeMode, htfCheck, smc, delta, aiExit } }).catch(() => undefined);
  return NextResponse.json(await view());
}
