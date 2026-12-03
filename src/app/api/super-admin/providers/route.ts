import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { ensureDefaultDatabaseRecords, prisma } from '@/lib/db/prisma';
import { defaultProviderManager } from '@/lib/market/providerManager';
import { writeAuditLog } from '@/lib/security/audit';
import { requirePermission } from '@/lib/security/auth';
import { getClientIp } from '@/lib/security/rateLimit';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';
import {
  getAllPublicProviderKeyStatuses,
  invalidateProviderAndVaultCaches,
} from '@/lib/security/secretVault';

const ProviderUpdateSchema = z.object({
  providers: z
    .array(
      z.object({
        provider: z.enum(['TWELVE_DATA', 'SECONDARY_MARKET', 'TERTIARY_MARKET']),
        enabled: z.boolean(),
        priority: z.number().int().min(1).max(10),
        cacheTtlSeconds: z.number().int().min(5).max(3600),
        cooldownSeconds: z.number().int().min(10).max(3600),
        allowEnvFallback: z.boolean(),
        baseUrl: z.string().url().nullable().optional(),
      })
    )
    .optional(),
  strictLiveOnlyMode: z.boolean().optional(),
  demoFallbackAllowed: z.boolean().optional(),
  autoFallbackEnabled: z.boolean().optional(),
  resetCircuitBreakers: z.boolean().optional(),
});

export async function GET(req: NextRequest) {
  const auth = await requirePermission(req, 'MANAGE_PROVIDERS');
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  await ensureDefaultDatabaseRecords();

  const [configs, systemSetting, keyStatuses, runtimeHealth] = await Promise.all([
    prisma.providerConfiguration.findMany({ orderBy: { priority: 'asc' } }),
    prisma.systemSetting.findUnique({ where: { id: 'default' } }),
    getAllPublicProviderKeyStatuses(),
    defaultProviderManager.getHealthStatusesAsync(),
  ]);

  return NextResponse.json(
    {
      configurations: configs,
      systemRouting: {
        strictLiveOnlyMode: systemSetting?.strictLiveOnlyMode ?? false,
        demoFallbackAllowed: !(systemSetting?.strictLiveOnlyMode ?? false),
        autoFallbackEnabled: systemSetting?.autoFallbackEnabled ?? true,
      },
      keyStatuses: keyStatuses.filter((k) => k.isMarketProvider),
      runtimeHealth,
    },
    { status: 200 }
  );
}

export async function PUT(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) {
    return NextResponse.json({ error: 'CSRF origin check failed.' }, { status: 403 });
  }

  const auth = await requirePermission(req, 'MANAGE_PROVIDERS');
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const bodyResult = await parseSafeJsonBody(req, 32768);
  if (!bodyResult.ok) {
    return NextResponse.json({ error: bodyResult.error }, { status: bodyResult.status });
  }

  const parsed = ProviderUpdateSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid provider configuration payload.', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const payload = parsed.data;
  const actor = auth.actor.user;
  const ip = getClientIp(req);

  await ensureDefaultDatabaseRecords();

  if (payload.providers) {
    for (const p of payload.providers) {
      await prisma.providerConfiguration.updateMany({
        where: { provider: p.provider },
        data: {
          enabled: p.enabled,
          priority: p.priority,
          cacheTtlSeconds: p.cacheTtlSeconds,
          cooldownSeconds: p.cooldownSeconds,
          allowEnvFallback: p.allowEnvFallback,
          ...(p.baseUrl !== undefined ? { baseUrl: p.baseUrl } : {}),
        },
      });
    }
  }

  if (
    payload.strictLiveOnlyMode !== undefined ||
    payload.demoFallbackAllowed !== undefined ||
    payload.autoFallbackEnabled !== undefined
  ) {
    const nextStrictLive =
      payload.strictLiveOnlyMode !== undefined
        ? payload.strictLiveOnlyMode
        : payload.demoFallbackAllowed !== undefined
          ? !payload.demoFallbackAllowed
          : undefined;

    await prisma.systemSetting.update({
      where: { id: 'default' },
      data: {
        ...(nextStrictLive !== undefined ? { strictLiveOnlyMode: nextStrictLive } : {}),
        ...(payload.autoFallbackEnabled !== undefined
          ? { autoFallbackEnabled: payload.autoFallbackEnabled }
          : {}),
      },
    });
  }

  if (payload.resetCircuitBreakers) {
    defaultProviderManager.resetCircuitBreakers();
  }

  await invalidateProviderAndVaultCaches();

  await writeAuditLog({
    actorId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'MARKET_PROVIDERS_CONFIGURATION_UPDATED',
    targetType: 'PROVIDER_CONFIGURATION',
    ipAddress: ip,
    metadata: {
      strictLiveOnlyMode: payload.strictLiveOnlyMode,
      demoFallbackAllowed: payload.demoFallbackAllowed,
      autoFallbackEnabled: payload.autoFallbackEnabled,
      resetCircuitBreakers: payload.resetCircuitBreakers,
      providersUpdated: payload.providers?.map((p) => ({
        provider: p.provider,
        enabled: p.enabled,
        priority: p.priority,
      })),
    },
  });

  const [configs, systemSetting, runtimeHealth] = await Promise.all([
    prisma.providerConfiguration.findMany({ orderBy: { priority: 'asc' } }),
    prisma.systemSetting.findUnique({ where: { id: 'default' } }),
    defaultProviderManager.getHealthStatusesAsync(),
  ]);

  return NextResponse.json(
    {
      configurations: configs,
      systemRouting: {
        strictLiveOnlyMode: systemSetting?.strictLiveOnlyMode ?? false,
        demoFallbackAllowed: !(systemSetting?.strictLiveOnlyMode ?? false),
        autoFallbackEnabled: systemSetting?.autoFallbackEnabled ?? true,
      },
      runtimeHealth,
      message: 'Market provider priorities and routing settings updated and caches invalidated.',
    },
    { status: 200 }
  );
}
