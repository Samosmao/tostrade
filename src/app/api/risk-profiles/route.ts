import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { RiskProfileInputSchema } from '@/lib/risk/riskEngine';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';
import { z } from 'zod';

const CreateRiskSchema = RiskProfileInputSchema.extend({ name: z.string().min(2).max(64) });

export async function GET(req: NextRequest) {
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  const profiles = await prisma.riskProfile.findMany({
    where: { userId: actor.user.id },
    orderBy: { createdAt: 'desc' },
  });
  return NextResponse.json({ profiles });
}

export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) return NextResponse.json({ error: 'CSRF failed.' }, { status: 403 });
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });

  const body = await parseSafeJsonBody(req, 8192);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
  const parsed = CreateRiskSchema.safeParse(body.data);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid risk profile.' }, { status: 400 });

  const profile = await prisma.riskProfile.create({
    data: { ...parsed.data, userId: actor.user.id },
  });
  return NextResponse.json({ profile }, { status: 201 });
}
