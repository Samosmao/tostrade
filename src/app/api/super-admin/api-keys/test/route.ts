import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { writeAuditLog } from '@/lib/security/audit';
import { requirePermission } from '@/lib/security/auth';
import { testProviderConnectionServerSide } from '@/lib/security/providerTester';
import { getClientIp } from '@/lib/security/rateLimit';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';
import { getAllPublicProviderKeyStatuses } from '@/lib/security/secretVault';

const TestKeyRequestSchema = z.object({
  provider: z.enum(['GROQ', 'TWELVE_DATA', 'SECONDARY_MARKET', 'TERTIARY_MARKET']),
  candidateApiKey: z.string().max(512).optional(),
});

export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) {
    return NextResponse.json({ error: 'CSRF origin check failed.' }, { status: 403 });
  }

  const auth = await requirePermission(req, 'MANAGE_API_KEYS');
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const bodyResult = await parseSafeJsonBody(req, 16384);
  if (!bodyResult.ok) {
    return NextResponse.json({ error: bodyResult.error }, { status: bodyResult.status });
  }

  const parsed = TestKeyRequestSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid provider test payload.', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { provider, candidateApiKey } = parsed.data;
  const actor = auth.actor.user;
  const ip = getClientIp(req);

  const testResult = await testProviderConnectionServerSide({
    provider,
    candidateApiKey,
  });

  await writeAuditLog({
    actorId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'PROVIDER_CONNECTION_TESTED',
    targetType: 'PROVIDER_SECRET',
    targetId: provider,
    ipAddress: ip,
    metadata: {
      provider,
      success: testResult.success,
      statusLabel: testResult.statusLabel,
      latencyMs: testResult.latencyMs,
    },
  });

  const providers = await getAllPublicProviderKeyStatuses();

  return NextResponse.json(
    {
      testResult,
      providers,
    },
    { status: 200 }
  );
}
