import { PrismaClient, User } from '@prisma/client';

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
  defaultsInitialized?: boolean;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}

export interface SafeSerializedUser {
  id: string;
  fullName: string;
  email: string;
  role: 'SUPER_ADMIN' | 'ADMIN' | 'USER';
  status: 'ACTIVE' | 'SUSPENDED' | 'DISABLED';
  mfaEnabled: boolean;
  mustChangePassword: boolean;
  aiQuotaOverride: number | null;
  aiAccessAllowed: boolean;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
  lastActivityAt: string | null;
}

/**
 * Strips passwordHash, mfaSecretEncrypted, and mfaRecoveryCodesHash so sensitive
 * fields are NEVER leaked in API responses.
 */
export function toSafeUser(user: User): SafeSerializedUser {
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    role: user.role,
    status: user.status,
    mfaEnabled: user.mfaEnabled,
    mustChangePassword: Boolean(user.mustChangePassword),
    aiQuotaOverride: user.aiQuotaOverride,
    aiAccessAllowed: user.aiAccessAllowed,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
    lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
    lastActivityAt: user.lastActivityAt ? user.lastActivityAt.toISOString() : null,
  };
}

/**
 * Ensures singleton configuration rows exist in PostgreSQL (`SystemSetting`, `AIConfiguration`,
 * and default `ProviderConfiguration` entries).
 */
export async function ensureDefaultDatabaseRecords(): Promise<void> {
  if (globalForPrisma.defaultsInitialized) return;
  try {
    await prisma.systemSetting.upsert({
      where: { id: 'default' },
      update: {},
      create: {
        id: 'default',
        applicationName: 'GoldVision AI',
        defaultLanguage: 'en',
        defaultTheme: 'light',
        defaultTimeframe: 'M15',
        registrationEnabled: false,
        aiAnalysisEnabled: true,
        maintenanceMode: false,
        defaultStrategyId: 'preset-ema-trend',
        providerRefreshPolicy: 'INTERVAL_AND_MANUAL',
        strictLiveOnlyMode: false,
        autoFallbackEnabled: true,
        maxUserAiRequestsPerDay: 25,
        signalHistoryRetentionDays: 90,
        requireAdminMfaInProd: false,
      },
    });

    await prisma.aIConfiguration.upsert({
      where: { id: 'default' },
      update: {},
      create: {
        id: 'default',
        modelId: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
        aiEnabled: true,
        maxOutputTokens: 1200,
        temperature: 0.15,
        dailyRequestLimitPerUser: 25,
        allowUserRoleAiAccess: true,
        allowAdminRoleAiAccess: true,
        allowEnvKeyFallback: true,
        defaultLanguage: 'en',
        timeoutMs: 12000,
        errorHandlingMode: 'DETERMINISTIC_FALLBACK',
      },
    });

    const defaultProviders = [
      {
        provider: 'TWELVE_DATA' as const,
        displayName: 'Twelve Data (XAU/USD Primary)',
        baseUrl: 'https://api.twelvedata.com',
        priority: 1,
        cacheTtlSeconds: 30,
        rateLimitPerMinute: 8,
        cooldownSeconds: 60,
      },
      {
        provider: 'SECONDARY_MARKET' as const,
        displayName: 'Secondary Market Provider (Alpha Vantage / Backup)',
        baseUrl: 'https://www.alphavantage.co/query',
        priority: 2,
        cacheTtlSeconds: 45,
        rateLimitPerMinute: 5,
        cooldownSeconds: 60,
      },
      {
        provider: 'TERTIARY_MARKET' as const,
        displayName: 'Tertiary Market Provider (Finnhub / GoldAPI Backup)',
        baseUrl: 'https://finnhub.io/api/v1',
        priority: 3,
        cacheTtlSeconds: 60,
        rateLimitPerMinute: 10,
        cooldownSeconds: 60,
      },
    ];

    for (const dp of defaultProviders) {
      await prisma.providerConfiguration.upsert({
        where: { provider: dp.provider },
        update: {},
        create: {
          provider: dp.provider,
          displayName: dp.displayName,
          baseUrl: dp.baseUrl,
          enabled: true,
          priority: dp.priority,
          cacheTtlSeconds: dp.cacheTtlSeconds,
          rateLimitPerMinute: dp.rateLimitPerMinute,
          cooldownSeconds: dp.cooldownSeconds,
          allowEnvFallback: true,
        },
      });
    }

    globalForPrisma.defaultsInitialized = true;
  } catch {
    // Allow callers to retry if DB is still warming up
  }
}
