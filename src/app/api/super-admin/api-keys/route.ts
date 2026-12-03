import {parseTwelveKeys} from '@/lib/market/providerKeys';
import { parseKeyList } from '@/lib/ai/keyPool';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db/prisma';
import { defaultProviderManager } from '@/lib/market/providerManager';
import { writeAuditLog } from '@/lib/security/audit';
import { requirePermission } from '@/lib/security/auth';
import { getClientIp } from '@/lib/security/rateLimit';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';
import {
  getAllPublicProviderKeyStatuses,
  invalidateProviderAndVaultCaches,
  upsertEncryptedProviderSecret,
} from '@/lib/security/secretVault';

const ManagedProviderEnum = z.enum([
  'GROQ',
  'TWELVE_DATA',
  'SECONDARY_MARKET',
  'TERTIARY_MARKET',
]);

const SaveApiKeySchema = z.object({
  provider: ManagedProviderEnum,
  apiKey: z.string().min(4).max(6000),
  enabled: z.boolean().default(true),
});

const ToggleApiKeySchema = z.object({
  provider: ManagedProviderEnum,
  enabled: z.boolean(),
});

const DeleteApiKeySchema = z.object({
  provider: ManagedProviderEnum,
});

export async function GET(req: NextRequest) {
  const auth = await requirePermission(req, 'MANAGE_API_KEYS');
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const providers = await getAllPublicProviderKeyStatuses();
  return NextResponse.json({ providers }, { status: 200 });
}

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

  const parsed = SaveApiKeySchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid API key payload.', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { provider, apiKey, enabled } = parsed.data;
  const actor = auth.actor.user;
  const ip = getClientIp(req);

  if(provider==='TWELVE_DATA'){try{parseTwelveKeys(apiKey);}catch{return NextResponse.json({error:'Enter 1–10 valid keys separated by commas, with no empty entries.'},{status:400});}}
  else { try { parseKeyList(apiKey); } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'Invalid key list.' }, { status: 400 }); } }
  const saved = await upsertEncryptedProviderSecret({
    provider,
    rawApiKey: apiKey,
    enabled,
  });

  if (provider !== 'GROQ') {
    await prisma.providerConfiguration.updateMany({
      where: { provider },
      data: { enabled },
    });
  } else {
    await prisma.aIConfiguration.updateMany({
      where: { id: 'default' },
      data: { aiEnabled: enabled },
    });
  }

  defaultProviderManager.resetCircuitBreakers();
  await invalidateProviderAndVaultCaches();

  await writeAuditLog({
    actorId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'API_KEY_SAVED_ENCRYPTED',
    targetType: 'PROVIDER_SECRET',
    targetId: provider,
    ipAddress: ip,
    metadata: {
      provider,
      maskedPreview: saved.maskedPreview,
      encryptionVersion: saved.encryptionVersion,
      enabled: saved.enabled,
    },
  });

  const providers = await getAllPublicProviderKeyStatuses();
  return NextResponse.json(
    {
      saved,
      providers,
      message: `${provider} API key encrypted with AES-256-GCM and stored in PostgreSQL.`,
    },
    { status: 200 }
  );
}

export async function PATCH(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) {
    return NextResponse.json({ error: 'CSRF origin check failed.' }, { status: 403 });
  }

  const auth = await requirePermission(req, 'MANAGE_API_KEYS');
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const bodyResult = await parseSafeJsonBody(req, 8192);
  if (!bodyResult.ok) {
    return NextResponse.json({ error: bodyResult.error }, { status: bodyResult.status });
  }

  const parsed = ToggleApiKeySchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid toggle payload.', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { provider, enabled } = parsed.data;
  const actor = auth.actor.user;
  const ip = getClientIp(req);

  await prisma.providerSecret.updateMany({
    where: { provider },
    data: { enabled },
  });

  if (provider !== 'GROQ') {
    await prisma.providerConfiguration.updateMany({
      where: { provider },
      data: { enabled },
    });
  } else {
    await prisma.aIConfiguration.updateMany({
      where: { id: 'default' },
      data: { aiEnabled: enabled },
    });
  }

  defaultProviderManager.resetCircuitBreakers();
  await invalidateProviderAndVaultCaches();

  await writeAuditLog({
    actorId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: enabled ? 'PROVIDER_KEY_ENABLED' : 'PROVIDER_KEY_DISABLED',
    targetType: 'PROVIDER_SECRET',
    targetId: provider,
    ipAddress: ip,
    metadata: { provider, enabled },
  });

  const providers = await getAllPublicProviderKeyStatuses();
  return NextResponse.json({ providers }, { status: 200 });
}

export async function DELETE(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) {
    return NextResponse.json({ error: 'CSRF origin check failed.' }, { status: 403 });
  }

  const auth = await requirePermission(req, 'MANAGE_API_KEYS');
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const bodyResult = await parseSafeJsonBody(req, 8192);
  if (!bodyResult.ok) {
    return NextResponse.json({ error: bodyResult.error }, { status: bodyResult.status });
  }

  const parsed = DeleteApiKeySchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid delete payload.', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { provider } = parsed.data;
  const actor = auth.actor.user;
  const ip = getClientIp(req);

  await prisma.providerSecret.deleteMany({
    where: { provider },
  });

  defaultProviderManager.resetCircuitBreakers();
  await invalidateProviderAndVaultCaches();

  await writeAuditLog({
    actorId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'API_KEY_REMOVED',
    targetType: 'PROVIDER_SECRET',
    targetId: provider,
    ipAddress: ip,
    metadata: { provider },
  });

  const providers = await getAllPublicProviderKeyStatuses();
  return NextResponse.json(
    {
      removed: provider,
      providers,
      message: `Stored encrypted key for ${provider} has been deleted from PostgreSQL.`,
    },
    { status: 200 }
  );
}
