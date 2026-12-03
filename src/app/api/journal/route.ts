import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db/prisma';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';

const PatchJournalSchema = z.object({
  entryId: z.string().min(1),
  setupTag: z.string().max(64).optional(),
  emotionTag: z.string().max(64).optional(),
  notes: z.string().max(2000).optional(),
  rating: z.number().int().min(1).max(5).optional(),
  ruleAdherenceScore: z.number().int().min(0).max(100).optional(),
});

export async function GET(req: NextRequest) {
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });

  const entries = await prisma.tradeJournalEntry.findMany({
    where: { userId: actor.user.id },
    include: { position: true },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  return NextResponse.json({ entries });
}

export async function PATCH(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) return NextResponse.json({ error: 'CSRF failed.' }, { status: 403 });
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });

  const body = await parseSafeJsonBody(req, 16384);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
  const parsed = PatchJournalSchema.safeParse(body.data);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid journal update.' }, { status: 400 });

  const existing = await prisma.tradeJournalEntry.findFirst({
    where: { id: parsed.data.entryId, userId: actor.user.id },
  });
  if (!existing) return NextResponse.json({ error: 'Journal entry not found.' }, { status: 404 });

  const updated = await prisma.tradeJournalEntry.update({
    where: { id: existing.id },
    data: {
      setupTag: parsed.data.setupTag ?? existing.setupTag,
      emotionTag: parsed.data.emotionTag ?? existing.emotionTag,
      notes: parsed.data.notes ?? existing.notes,
      rating: parsed.data.rating ?? existing.rating,
      ruleAdherenceScore: parsed.data.ruleAdherenceScore ?? existing.ruleAdherenceScore,
    },
  });
  return NextResponse.json({ entry: updated });
}
