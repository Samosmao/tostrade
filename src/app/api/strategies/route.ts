import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db/prisma';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';
import { StrategyConfigSchema } from '@/types/strategy';

const CreateStrategySchema = z.object({
  name: z.string().min(2).max(80),
  description: z.string().min(2).max(500),
  config: StrategyConfigSchema,
  aiPrompt: z.string().max(1000).optional(),
});

export async function GET(req: NextRequest) {
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  const strategies = await prisma.strategy.findMany({
    where: { userId: actor.user.id },
    include: { versions: { orderBy: { versionNumber: 'desc' }, take: 10 } },
    orderBy: { updatedAt: 'desc' },
  });
  return NextResponse.json({ strategies });
}

export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) return NextResponse.json({ error: 'CSRF failed.' }, { status: 403 });
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });

  const body = await parseSafeJsonBody(req, 32768);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
  const parsed = CreateStrategySchema.safeParse(body.data);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid strategy payload.' }, { status: 400 });

  const strategy = await prisma.strategy.create({
    data: {
      userId: actor.user.id,
      name: parsed.data.name,
      description: parsed.data.description,
      symbol: 'XAUUSD',
      versions: {
        create: {
          versionNumber: 1,
          configJson: JSON.stringify(parsed.data.config),
          aiPrompt: parsed.data.aiPrompt,
          changeSummary: 'Initial version',
        },
      },
    },
    include: { versions: true },
  });

  if (strategy.versions[0]) {
    await prisma.strategy.update({
      where: { id: strategy.id },
      data: { activeVersionId: strategy.versions[0].id },
    });
  }

  return NextResponse.json({ strategy }, { status: 201 });
}
