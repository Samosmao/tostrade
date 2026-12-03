import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db/prisma';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';

const CreateAccountSchema = z.object({
  accountNumber: z.string().min(3).max(64),
  serverName: z.string().min(2).max(128),
  accountMode: z.enum(['DEMO', 'LIVE']).default('DEMO'),
  balance: z.number().positive().default(10000),
  leverage: z.number().int().min(1).max(2000).default(100),
});

export async function GET(req: NextRequest) {
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });

  const accounts = await prisma.tradingAccount.findMany({
    where: { userId: actor.user.id },
    include: { bridgeHosts: { select: { id: true, name: true, hostType: true, isActive: true, lastSeenAt: true } } },
    orderBy: { createdAt: 'desc' },
  });
  return NextResponse.json({ accounts });
}

export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) return NextResponse.json({ error: 'CSRF failed.' }, { status: 403 });
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });

  const body = await parseSafeJsonBody(req, 8192);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
  const parsed = CreateAccountSchema.safeParse(body.data);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid account payload.' }, { status: 400 });

  if (parsed.data.accountMode !== 'DEMO') {
    return NextResponse.json(
      { error: 'LIVE / real-money accounts are strictly prohibited. Only MT5 DEMO accounts are allowed.' },
      { status: 403 }
    );
  }

  const account = await prisma.tradingAccount.create({
    data: {
      userId: actor.user.id,
      broker: 'MT5',
      accountNumber: parsed.data.accountNumber,
      serverName: parsed.data.serverName,
      accountMode: 'DEMO',
      liveExecutionEnabled: false,
      balance: parsed.data.balance,
      equity: parsed.data.balance,
      freeMargin: parsed.data.balance,
      leverage: parsed.data.leverage,
    },
  });
  return NextResponse.json({ account }, { status: 201 });
}
