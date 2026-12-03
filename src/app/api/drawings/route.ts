import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db/prisma';
import { isDeskSymbol } from '@/lib/market/symbols';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { checkRateLimit, getClientIp } from '@/lib/security/rateLimit';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';
import { ChartDrawingSchema, type ChartDrawing } from '@/types/drawing';

/**
 * A member's own chart drawings. There is no way to name another member here: every read, write and
 * delete is scoped to the signed-in user's id taken from the session, never from the request.
 */

const MAX_PER_SYMBOL = 100;

async function member(req: NextRequest) {
  const actor = await getAuthenticatedDatabaseActor(req);
  return actor?.user.id ?? null;
}

export async function GET(req: NextRequest) {
  const userId = await member(req);
  if (!userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  const symbol = req.nextUrl.searchParams.get('symbol');
  if (!isDeskSymbol(symbol)) return NextResponse.json({ error: 'Unknown market.' }, { status: 400 });
  const rows = await prisma.userDrawing.findMany({ where: { userId, symbol }, orderBy: { createdAt: 'asc' }, take: MAX_PER_SYMBOL });
  const drawings: ChartDrawing[] = [];
  for (const row of rows) {
    try {
      const parsed = ChartDrawingSchema.safeParse(JSON.parse(row.dataJson));
      if (parsed.success) drawings.push(parsed.data);
    } catch { /* a damaged row is skipped, not fatal */ }
  }
  return NextResponse.json({ drawings }, { headers: { 'Cache-Control': 'no-store' } });
}

const SaveSchema = z.object({ drawing: ChartDrawingSchema });

/** Create or update one drawing. */
export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) return NextResponse.json({ error: 'CSRF origin verification failed.' }, { status: 403 });
  const userId = await member(req);
  if (!userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  const rl = checkRateLimit('draw:' + getClientIp(req), 'MARKET_DATA');
  if (!rl.allowed) return NextResponse.json({ error: 'Too many changes. Wait a moment.' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } });
  const body = await parseSafeJsonBody(req, 8192);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
  const parsed = SaveSchema.safeParse(body.data);
  if (!parsed.success || !isDeskSymbol(parsed.data.drawing.symbol) || parsed.data.drawing.id.length > 64) return NextResponse.json({ error: 'Invalid drawing.' }, { status: 400 });
  const d = parsed.data.drawing;
  const key = { userId_clientId: { userId, clientId: d.id } };
  const existing = await prisma.userDrawing.findUnique({ where: key, select: { id: true } });
  if (!existing && (await prisma.userDrawing.count({ where: { userId, symbol: d.symbol } })) >= MAX_PER_SYMBOL) {
    return NextResponse.json({ error: `You can keep up to ${MAX_PER_SYMBOL} drawings per market. Delete some first.` }, { status: 409 });
  }
  const dataJson = JSON.stringify(d);
  await prisma.userDrawing.upsert({ where: key, update: { symbol: d.symbol, dataJson }, create: { userId, clientId: d.id, symbol: d.symbol, dataJson } });
  return NextResponse.json({ ok: true });
}

/** Delete one drawing (?id=) or every drawing of one market (?symbol=). */
export async function DELETE(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) return NextResponse.json({ error: 'CSRF origin verification failed.' }, { status: 403 });
  const userId = await member(req);
  if (!userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  const id = req.nextUrl.searchParams.get('id');
  const symbol = req.nextUrl.searchParams.get('symbol');
  if (id && id.length <= 64) {
    await prisma.userDrawing.deleteMany({ where: { userId, clientId: id } });
  } else if (isDeskSymbol(symbol)) {
    await prisma.userDrawing.deleteMany({ where: { userId, symbol } });
  } else {
    return NextResponse.json({ error: 'Say which drawing or market to delete.' }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
