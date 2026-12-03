import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { ensureDefaultDatabaseRecords, prisma } from '@/lib/db/prisma';
import { writeAuditLog } from '@/lib/security/audit';
import { requirePermission } from '@/lib/security/auth';
import { getClientIp } from '@/lib/security/rateLimit';
import { AI_PROVIDER_PRESETS } from '@/lib/ai/providers';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';
import {
  getAllPublicProviderKeyStatuses,
  invalidateProviderAndVaultCaches,
  upsertEncryptedProviderSecret,
} from '@/lib/security/secretVault';

const UpdateAISettingsSchema = z.object({
  aiEnabled: z.boolean().optional(),
  defaultModel: z.string().min(3).max(120).optional(),
  fallbackModel: z.string().min(3).max(120).optional(),
  temperature: z.number().min(0).max(1.5).optional(),
  maxTokens: z.number().int().min(200).max(4096).optional(),
  timeoutMs: z.number().int().min(3000).max(60000).optional(),
  dailyRequestLimitPerUser: z.number().int().min(1).max(10000).optional(),
  allowUserRoleAiAccess: z.boolean().optional(),
  bilingualOutputEnabled: z.boolean().optional(),
  errorHandlingMode: z.enum(['DETERMINISTIC_FALLBACK', 'STRICT_ERROR']).optional(),
  allowEnvKeyFallback: z.boolean().optional(),
  newGroqApiKey: z.string().min(4).max(512).optional(),
  baseUrl: z.string().url().max(200).refine((value) => {
    try {
      const url = new URL(value);
      // Admin-only setting, but still refuse plain HTTP and internal hosts (SSRF guard).
      return url.protocol === 'https:' && !/^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1)/i.test(url.hostname);
    } catch {
      return false;
    }
  }, 'Base URL must be a public https:// endpoint.').optional(),
});



function formatAiConfigResponse(dbConfig: {
  aiEnabled: boolean;
  modelId: string;
  baseUrl: string;
  temperature: number;
  maxOutputTokens: number;
  timeoutMs: number;
  dailyRequestLimitPerUser: number;
  allowUserRoleAiAccess: boolean;
  defaultLanguage: string;
  errorHandlingMode: string;
  allowEnvKeyFallback: boolean;
} | null) {
  return {
    aiEnabled: dbConfig?.aiEnabled ?? true,
    defaultModel: dbConfig?.modelId ?? 'llama-3.3-70b-versatile',
    baseUrl: dbConfig?.baseUrl ?? 'https://api.groq.com/openai/v1',
    fallbackModel: 'llama-3.1-8b-instant',
    temperature: dbConfig?.temperature ?? 0.15,
    maxTokens: dbConfig?.maxOutputTokens ?? 1400,
    timeoutMs: dbConfig?.timeoutMs ?? 15000,
    dailyRequestLimitPerUser: dbConfig?.dailyRequestLimitPerUser ?? 25,
    allowUserRoleAiAccess: dbConfig?.allowUserRoleAiAccess ?? true,
    bilingualOutputEnabled: true,
    errorHandlingMode: (dbConfig?.errorHandlingMode ?? 'DETERMINISTIC_FALLBACK') as
      | 'DETERMINISTIC_FALLBACK'
      | 'STRICT_ERROR',
    allowEnvKeyFallback: dbConfig?.allowEnvKeyFallback ?? true,
  };
}

export async function GET(req: NextRequest) {
  const auth = await requirePermission(req, 'MANAGE_AI_SETTINGS');
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  await ensureDefaultDatabaseRecords();

  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [aiConfig, keyStatuses, recentUsage, totalRequests, requests24h] = await Promise.all([
    prisma.aIConfiguration.findUnique({ where: { id: 'default' } }),
    getAllPublicProviderKeyStatuses(),
    prisma.aIUsageRecord.findMany({
      orderBy: { createdAt: 'desc' },
      take: 15,
    }),
    prisma.aIUsageRecord.count(),
    prisma.aIUsageRecord.count({ where: { createdAt: { gte: since24h } } }),
  ]);

  const groqKeyStatus = keyStatuses.find((k) => k.provider === 'GROQ') ?? null;

  return NextResponse.json(
    {
      aiConfig: formatAiConfigResponse(aiConfig),
      groqKeyStatus,
      usageMetrics: {
        totalRequests,
        requests24h,
        recentUsage,
      },
      availableModels: AI_PROVIDER_PRESETS.flatMap((preset) => preset.models),
      providerPresets: AI_PROVIDER_PRESETS,
    },
    { status: 200 }
  );
}

export async function PUT(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) {
    return NextResponse.json({ error: 'CSRF origin check failed.' }, { status: 403 });
  }

  const auth = await requirePermission(req, 'MANAGE_AI_SETTINGS');
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const bodyResult = await parseSafeJsonBody(req, 16384);
  if (!bodyResult.ok) {
    return NextResponse.json({ error: bodyResult.error }, { status: bodyResult.status });
  }

  const parsed = UpdateAISettingsSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid AI settings payload.', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const payload = parsed.data;
  const actor = auth.actor.user;
  const ip = getClientIp(req);

  await ensureDefaultDatabaseRecords();

  if (payload.newGroqApiKey && payload.newGroqApiKey.trim().length >= 4) {
    await upsertEncryptedProviderSecret({
      provider: 'GROQ',
      rawApiKey: payload.newGroqApiKey.trim(),
      enabled: payload.aiEnabled ?? true,
    });
  }

  const updatedConfig = await prisma.aIConfiguration.update({
    where: { id: 'default' },
    data: {
      ...(payload.aiEnabled !== undefined ? { aiEnabled: payload.aiEnabled } : {}),
      ...(payload.defaultModel !== undefined ? { modelId: payload.defaultModel } : {}),
      ...(payload.baseUrl !== undefined ? { baseUrl: payload.baseUrl } : {}),
      ...(payload.temperature !== undefined ? { temperature: payload.temperature } : {}),
      ...(payload.maxTokens !== undefined ? { maxOutputTokens: payload.maxTokens } : {}),
      ...(payload.timeoutMs !== undefined ? { timeoutMs: payload.timeoutMs } : {}),
      ...(payload.dailyRequestLimitPerUser !== undefined
        ? { dailyRequestLimitPerUser: payload.dailyRequestLimitPerUser }
        : {}),
      ...(payload.allowUserRoleAiAccess !== undefined
        ? { allowUserRoleAiAccess: payload.allowUserRoleAiAccess }
        : {}),
      ...(payload.errorHandlingMode !== undefined
        ? { errorHandlingMode: payload.errorHandlingMode }
        : {}),
      ...(payload.allowEnvKeyFallback !== undefined
        ? { allowEnvKeyFallback: payload.allowEnvKeyFallback }
        : {}),
    },
  });

  await invalidateProviderAndVaultCaches();

  await writeAuditLog({
    actorId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'AI_SETTINGS_UPDATED',
    targetType: 'AI_CONFIGURATION',
    targetId: 'default',
    ipAddress: ip,
    metadata: {
      aiEnabled: updatedConfig.aiEnabled,
      defaultModel: updatedConfig.modelId,
      baseUrl: updatedConfig.baseUrl,
      temperature: updatedConfig.temperature,
      maxTokens: updatedConfig.maxOutputTokens,
      dailyRequestLimitPerUser: updatedConfig.dailyRequestLimitPerUser,
      allowUserRoleAiAccess: updatedConfig.allowUserRoleAiAccess,
      errorHandlingMode: updatedConfig.errorHandlingMode,
      updatedGroqKey: Boolean(payload.newGroqApiKey),
    },
  });

  const keyStatuses = await getAllPublicProviderKeyStatuses();
  const groqKeyStatus = keyStatuses.find((k) => k.provider === 'GROQ') ?? null;

  return NextResponse.json(
    {
      aiConfig: formatAiConfigResponse(updatedConfig),
      groqKeyStatus,
      message: 'AI settings updated and active immediately.',
    },
    { status: 200 }
  );
}
