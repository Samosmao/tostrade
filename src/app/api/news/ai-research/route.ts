import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db/prisma';
import { toDeskSymbol } from '@/lib/market/symbols';
import { findPreNewsTarget, getCachedPreNewsResearch, runPreNewsAiResearch } from '@/lib/news/newsAiResearch';
import { getCalendar } from '@/lib/news/newsService';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { checkRateLimit, getClientIp } from '@/lib/security/rateLimit';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';

const RequestSchema = z.object({
  symbol: z.string().optional(),
  eventId: z.string().max(120).optional(),
  force: z.boolean().optional(),
  phase: z.enum(['PRE_NEWS', 'POST_NEWS']).optional(),
});

export async function GET(req: NextRequest) {
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });

  const rl = checkRateLimit('news-ai-get:' + getClientIp(req), 'MARKET_DATA');
  if (!rl.allowed) return NextResponse.json({ error: 'Too many requests.' }, { status: 429 });

  const symbol = toDeskSymbol(req.nextUrl.searchParams.get('symbol') ?? 'XAU/USD');
  const events = await getCalendar();
  const nowSec = Math.floor(Date.now() / 1000);
  const target = findPreNewsTarget(events, nowSec);

  const desiredPhase = target?.inPostNewsWindow ? 'POST_NEWS' : 'PRE_NEWS';
  let research = getCachedPreNewsResearch(symbol, target?.event.id, desiredPhase);
  if (!research && (target?.inTenMinWindow || target?.inPostNewsWindow)) {
    const aiCfg = await prisma.aIConfiguration.findUnique({ where: { id: 'default' } }).catch(() => null);
    if ((!aiCfg || aiCfg.aiEnabled) && actor.user.aiAccessAllowed) {
      research = await runPreNewsAiResearch({ symbol, eventId: target.event.id, phase: desiredPhase });
    }
  }

  return NextResponse.json(
    { symbol, target, research, now: nowSec },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) {
    return NextResponse.json({ error: 'CSRF origin verification failed.' }, { status: 403 });
  }
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });

  const aiCfg = await prisma.aIConfiguration.findUnique({ where: { id: 'default' } }).catch(() => null);
  if (aiCfg && !aiCfg.aiEnabled) {
    return NextResponse.json({ error: 'AI Analysis is currently disabled.' }, { status: 403 });
  }
  if (!actor.user.aiAccessAllowed) {
    return NextResponse.json({ error: 'AI Analysis access is restricted for your account.' }, { status: 403 });
  }

  const rl = checkRateLimit('news-ai-post:' + actor.user.id, 'AI_ANALYSIS');
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Please wait a moment before running AI News Research again.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } },
    );
  }

  const body = await parseSafeJsonBody(req);
  const parsed = RequestSchema.safeParse(body ?? {});
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid request parameters.' }, { status: 400 });
  }

  const symbol = toDeskSymbol(parsed.data.symbol ?? 'XAU/USD');
  const research = await runPreNewsAiResearch({
    symbol,
    eventId: parsed.data.eventId,
    force: Boolean(parsed.data.force),
    phase: parsed.data.phase,
  });

  return NextResponse.json({ research }, { headers: { 'Cache-Control': 'no-store' } });
}
