import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db/prisma';
import { submitOrderCandidate } from '@/lib/execution/orderOrchestrator';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';

const CreateOrderSchema = z.object({
  idempotencyKey: z.string().min(8).max(128),
  accountId: z.string().min(1),
  botId: z.string().optional(),
  signalId: z.string().optional(),
  symbol: z.string().default('XAUUSD'),
  side: z.enum(['BUY', 'SELL']),
  orderType: z.enum(['MARKET', 'LIMIT', 'STOP']).default('MARKET'),
  entryPrice: z.number().positive(),
  stopLoss: z.number().positive(),
  takeProfit: z.number().positive(),
  spreadPoints: z.number().nonnegative().default(25),
  mode: z.enum(['MANUAL', 'AUTO']).default('MANUAL'),
  riskProfileId: z.string().optional(),
});

export async function GET(req: NextRequest) {
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });

  const orders = await prisma.order.findMany({
    where: { userId: actor.user.id },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  return NextResponse.json({ orders });
}

export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) {
    return NextResponse.json({ error: 'CSRF origin verification failed.' }, { status: 403 });
  }
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });

  const body = await parseSafeJsonBody(req, 16384);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });

  const parsed = CreateOrderSchema.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid order payload.', details: parsed.error.flatten() }, { status: 400 });
  }

  try {
    const result = await submitOrderCandidate({ ...parsed.data, userId: actor.user.id });
    return NextResponse.json(result, { status: result.deduplicated ? 200 : 201 });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Order submission failed.' }, { status: 400 });
  }
}
