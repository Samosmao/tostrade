import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { generateStrategyFromPrompt } from '@/lib/ai/strategyGenerator';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';

const GenSchema = z.object({
  prompt: z.string().min(5).max(1000),
  preferredTimeframe: z.enum(['M1', 'M5', 'M15', 'H1', 'H4']).default('M15'),
});

export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) return NextResponse.json({ error: 'CSRF failed.' }, { status: 403 });
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });

  const body = await parseSafeJsonBody(req, 8192);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
  const parsed = GenSchema.safeParse(body.data);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid prompt payload.' }, { status: 400 });

  const result = await generateStrategyFromPrompt(parsed.data);
  return NextResponse.json(result);
}
