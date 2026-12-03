import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db/prisma';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';

const CreateBotSchema = z.object({
  accountId: z.string().min(1),
  strategyVersionId: z.string().min(1),
  riskProfileId: z.string().min(1),
  name: z.string().min(2).max(80),
  executionMode: z.enum(['MANUAL', 'AUTO']).default('MANUAL'),
  autoExecutionConsent: z.boolean().default(false),
  newsFilterEnabled: z.boolean().default(true),
  timeframes: z.array(z.enum(['M1', 'M5', 'M15', 'H1', 'H4'])).min(1).default(['M5', 'M15', 'H1']),
});

export async function GET(req: NextRequest) {
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  const bots = await prisma.tradingBot.findMany({
    where: { userId: actor.user.id },
    include: { account: true, riskProfile: true, strategyVersion: { include: { strategy: true } } },
    orderBy: { updatedAt: 'desc' },
  });
  return NextResponse.json({ bots });
}

export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) return NextResponse.json({ error: 'CSRF failed.' }, { status: 403 });
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });

  const body = await parseSafeJsonBody(req, 16384);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
  const parsed = CreateBotSchema.safeParse(body.data);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid bot payload.' }, { status: 400 });

  const account = await prisma.tradingAccount.findFirst({
    where: { id: parsed.data.accountId, userId: actor.user.id },
  });
  if (!account || account.accountMode !== 'DEMO' || account.liveExecutionEnabled) {
    return NextResponse.json({ error: 'Valid DEMO trading account required.' }, { status: 403 });
  }

  if (parsed.data.executionMode === 'AUTO' && !parsed.data.autoExecutionConsent) {
    return NextResponse.json(
      { error: 'Explicit autoExecutionConsent is required before enabling AUTO mode.' },
      { status: 400 }
    );
  }

  const bot = await prisma.tradingBot.create({
    data: {
      userId: actor.user.id,
      accountId: account.id,
      strategyVersionId: parsed.data.strategyVersionId,
      riskProfileId: parsed.data.riskProfileId,
      name: parsed.data.name,
      symbol: 'XAUUSD',
      executionMode: parsed.data.executionMode,
      status: 'STOPPED',
      timeframesJson: JSON.stringify(parsed.data.timeframes),
      newsFilterEnabled: parsed.data.newsFilterEnabled,
      autoExecutionConsent: parsed.data.autoExecutionConsent,
      autoConsentAt: parsed.data.autoExecutionConsent ? new Date() : null,
    },
  });

  return NextResponse.json({ bot }, { status: 201 });
}
