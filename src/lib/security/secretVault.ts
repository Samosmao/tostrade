import {parseTwelveKeys} from '@/lib/market/providerKeys';
import { parseKeyList } from '@/lib/ai/keyPool';
import { ManagedProviderId } from '@prisma/client';
import { ensureDefaultDatabaseRecords, prisma } from '@/lib/db/prisma';
import { getServerEnv } from '@/lib/env';
import { sharedMarketCache } from '@/lib/market/cache';
import { decryptSecret, encryptSecret, formatMaskedKeyPreview } from './encryption';
import { redactSecrets } from './sanitize';

export interface ResolvedProviderCredential {
  provider: ManagedProviderId;
  configured: boolean;
  enabled: boolean;
  apiKey: string | null;
  apiKeys?: string[];
  source: 'DATABASE_VAULT' | 'ENV_FALLBACK' | 'UNAVAILABLE';
  maskedPreview: string | null;
  priority: number;
  cacheTtlSeconds: number;
  cooldownSeconds: number;
  baseUrl: string | null;
}

export interface PublicProviderKeyStatus {
  provider: ManagedProviderId;
  displayName: string;
  keyCount?: number;
  isMarketProvider: boolean;
  configured: boolean;
  source: 'DATABASE_VAULT' | 'ENV_FALLBACK' | 'UNAVAILABLE';
  enabled: boolean;
  priority: number | null;
  cacheTtlSeconds: number | null;
  maskedPreview: string | null;
  encryptionVersion: number | null;
  connectionStatus: string;
  lastTestedAt: string | null;
  lastSuccessfulAt: string | null;
  lastError: string | null;
  updatedAt: string | null;
}

interface VaultCacheSnapshot {
  fetchedAt: number;
  credentials: Record<ManagedProviderId, ResolvedProviderCredential>;
}

let vaultCache: VaultCacheSnapshot | null = null;
const VAULT_CACHE_TTL_MS = 1500;

/**
 * Every provider may hold several keys ("k1,k2"): Twelve Data with its own strict format,
 * the others with the generic list rules. A value that fails the list rules is kept as the
 * single key it always was, so nothing already stored stops working.
 */
function splitKeys(provider: ManagedProviderId, stored: string): string[] {
  if (provider === 'TWELVE_DATA') return parseTwelveKeys(stored);
  try { return parseKeyList(stored); } catch { return [stored.trim()]; }
}

/**
 * Immediately invalidates both the vault credential cache and the market candle cache.
 * Called automatically whenever a Super Admin updates an API key or provider configuration.
 */
export async function invalidateProviderAndVaultCaches(): Promise<void> {
  vaultCache = null;
  await sharedMarketCache.clear();
}

function getEnvKeyForProvider(provider: ManagedProviderId): string {
  const env = getServerEnv();
  switch (provider) {
    case 'GROQ':
      return env.GROQ_API_KEY?.trim() ?? '';
    case 'TWELVE_DATA':
      return env.TWELVE_DATA_API_KEY?.trim() ?? '';
    case 'SECONDARY_MARKET':
      return env.SECONDARY_MARKET_API_KEY?.trim() ?? '';
    case 'TERTIARY_MARKET':
      return env.TERTIARY_MARKET_API_KEY?.trim() ?? '';
  }
}

/**
 * Resolves the active API credential for a provider following the strict priority order:
 * 1. Valid, enabled database-managed `ProviderSecret` (decrypted with `APP_ENCRYPTION_KEY`)
 * 2. Server environment variable fallback when permitted and provider is enabled
 * 3. `UNAVAILABLE` if neither exists or provider is disabled
 */
export async function resolveProviderCredential(
  provider: ManagedProviderId
): Promise<ResolvedProviderCredential> {
  const now = Date.now();
  if (vaultCache && now - vaultCache.fetchedAt < VAULT_CACHE_TTL_MS) {
    return vaultCache.credentials[provider];
  }

  await ensureDefaultDatabaseRecords();

  const [secrets, providerConfigs, aiConfig] = await Promise.all([
    prisma.providerSecret.findMany(),
    prisma.providerConfiguration.findMany(),
    prisma.aIConfiguration.findUnique({ where: { id: 'default' } }),
  ]);

  const secretMap = new Map(secrets.map((s) => [s.provider, s]));
  const configMap = new Map(providerConfigs.map((c) => [c.provider, c]));

  const allIds: ManagedProviderId[] = [
    'GROQ',
    'TWELVE_DATA',
    'SECONDARY_MARKET',
    'TERTIARY_MARKET',
  ];

  const resolved = {} as Record<ManagedProviderId, ResolvedProviderCredential>;

  for (const id of allIds) {
    const dbSecret = secretMap.get(id);
    const dbConfig = configMap.get(id);

    const configEnabled =
      id === 'GROQ' ? (aiConfig?.aiEnabled ?? true) : (dbConfig?.enabled ?? true);
    const allowEnvFallback =
      id === 'GROQ'
        ? (aiConfig?.allowEnvKeyFallback ?? true)
        : (dbConfig?.allowEnvFallback ?? true);

    const priority = dbConfig?.priority ?? (id === 'TWELVE_DATA' ? 1 : id === 'SECONDARY_MARKET' ? 2 : 3);
    const cacheTtlSeconds = dbConfig?.cacheTtlSeconds ?? 30;
    const cooldownSeconds = dbConfig?.cooldownSeconds ?? 60;
    const baseUrl = dbConfig?.baseUrl ?? null;

    // If explicitly disabled in ProviderConfiguration / AIConfiguration or ProviderSecret
    if (!configEnabled || (dbSecret && !dbSecret.enabled)) {
      resolved[id] = {
        provider: id,
        configured: Boolean(dbSecret),
        enabled: false,
        apiKey: null,
        source: 'UNAVAILABLE',
        maskedPreview: dbSecret ? formatMaskedKeyPreview(dbSecret.lastFour) : null,
        priority,
        cacheTtlSeconds,
        cooldownSeconds,
        baseUrl,
      };
      continue;
    }

    // Priority 1: Valid, enabled database-managed secret
    if (dbSecret && dbSecret.enabled) {
      try {
        const decryptedKey = decryptSecret(dbSecret.encryptedValue);
        if (decryptedKey && decryptedKey.trim().length >= 4) {
          resolved[id] = {
            provider: id,
            configured: true,
            enabled: true,
            apiKey: splitKeys(id, decryptedKey)[0]!,
            apiKeys: splitKeys(id, decryptedKey),
            source: 'DATABASE_VAULT',
            maskedPreview: formatMaskedKeyPreview(dbSecret.lastFour),
            priority,
            cacheTtlSeconds,
            cooldownSeconds,
            baseUrl,
          };
          continue;
        }
      } catch {
        // Decryption failed — fall through to unavailable
      }
    }

    // Priority 2: Server environment variable fallback when permitted
    const envKey = getEnvKeyForProvider(id);
    if (allowEnvFallback && envKey.length > 5 && !envKey.startsWith('your_')) {
      const lastFour = envKey.slice(-4);
      resolved[id] = {
        provider: id,
        configured: true,
        enabled: true,
        apiKey: splitKeys(id, envKey)[0]!,
        apiKeys: splitKeys(id, envKey),
        source: 'ENV_FALLBACK',
        maskedPreview: formatMaskedKeyPreview(lastFour),
        priority,
        cacheTtlSeconds,
        cooldownSeconds,
        baseUrl,
      };
      continue;
    }

    // Priority 3: Unavailable
    resolved[id] = {
      provider: id,
      configured: false,
      enabled: configEnabled,
      apiKey: null,
      source: 'UNAVAILABLE',
      maskedPreview: null,
      priority,
      cacheTtlSeconds,
      cooldownSeconds,
      baseUrl,
    };
  }

  vaultCache = {
    fetchedAt: now,
    credentials: resolved,
  };

  return resolved[provider];
}

/**
 * Encrypts and upserts a provider API key in PostgreSQL (`ProviderSecret`).
 * Never returns the raw API key.
 */
export async function upsertEncryptedProviderSecret(params: {
  provider: ManagedProviderId;
  rawApiKey: string;
  enabled?: boolean;
}) {
  const existing = await prisma.providerSecret.findUnique({
    where: { provider: params.provider },
  });
  const nextVersion = existing ? existing.encryptionVersion + 1 : 1;
  // Stored normalised ("k1,k2") whatever separators the admin used; a single key is stored as itself.
  const envelope = encryptSecret(splitKeys(params.provider, params.rawApiKey).join(','), nextVersion);

  const saved = await prisma.providerSecret.upsert({
    where: { provider: params.provider },
    update: {
      encryptedValue: envelope.encryptedValue,
      encryptionVersion: envelope.encryptionVersion,
      lastFour: envelope.lastFour,
      enabled: params.enabled ?? true,
      lastTestStatus: 'UNTESTED',
      lastError: null,
    },
    create: {
      provider: params.provider,
      encryptedValue: envelope.encryptedValue,
      encryptionVersion: envelope.encryptionVersion,
      lastFour: envelope.lastFour,
      enabled: params.enabled ?? true,
      lastTestStatus: 'UNTESTED',
    },
  });

  await invalidateProviderAndVaultCaches();

  return {
    id: saved.id,
    provider: saved.provider,
    maskedPreview: formatMaskedKeyPreview(saved.lastFour),
    encryptionVersion: saved.encryptionVersion,
    enabled: saved.enabled,
    updatedAt: saved.updatedAt.toISOString(),
  };
}

/**
 * Records the result of a provider connection test or runtime request without exposing credentials.
 */
export async function recordProviderOutcome(params: {
  provider: ManagedProviderId;
  success: boolean;
  statusLabel?: string;
  errorMessage?: string | null;
  isTest?: boolean;
}): Promise<void> {
  const now = new Date();
  const safeError = params.errorMessage ? redactSecrets(params.errorMessage).slice(0, 300) : null;

  try {
    const existingSecret = await prisma.providerSecret.findUnique({
      where: { provider: params.provider },
    });
    if (existingSecret) {
      await prisma.providerSecret.update({
        where: { provider: params.provider },
        data: {
          ...(params.isTest
            ? {
                lastTestedAt: now,
                lastTestStatus: params.statusLabel ?? (params.success ? 'CONNECTED' : 'FAILED'),
              }
            : {}),
          ...(params.success ? { lastSuccessfulAt: now, lastError: null } : { lastError: safeError }),
        },
      });
    }

    if (params.provider !== 'GROQ') {
      await prisma.providerConfiguration.updateMany({
        where: { provider: params.provider },
        data: {
          requestCountTotal: { increment: 1 },
          ...(params.success
            ? { lastSuccessAt: now, lastErrorMessage: null }
            : {
                errorCountTotal: { increment: 1 },
                lastErrorAt: now,
                lastErrorMessage: safeError,
              }),
        },
      });
    }
  } catch {
    // Non-blocking telemetry update
  }
}

/**
 * Returns safe, masked status summaries for all 4 supported providers (`GROQ`, `TWELVE_DATA`,
 * `SECONDARY_MARKET`, `TERTIARY_MARKET`). NEVER includes `encryptedValue` or raw keys.
 */
export async function getAllPublicProviderKeyStatuses(): Promise<PublicProviderKeyStatus[]> {
  await ensureDefaultDatabaseRecords();
  vaultCache = null; // Ensure fresh status read for Super Admin UI

  const [secrets, configs, aiConfig] = await Promise.all([
    prisma.providerSecret.findMany(),
    prisma.providerConfiguration.findMany(),
    prisma.aIConfiguration.findUnique({ where: { id: 'default' } }),
  ]);

  const secretMap = new Map(secrets.map((s) => [s.provider, s]));
  const configMap = new Map(configs.map((c) => [c.provider, c]));

  const definitions: Array<{
    provider: ManagedProviderId;
    defaultName: string;
    isMarketProvider: boolean;
  }> = [
    {
      provider: 'GROQ',
      defaultName: 'Groq Cloud AI Inference (LPU)',
      isMarketProvider: false,
    },
    {
      provider: 'TWELVE_DATA',
      defaultName: 'Twelve Data (XAU/USD Primary)',
      isMarketProvider: true,
    },
    {
      provider: 'SECONDARY_MARKET',
      defaultName: 'Secondary Market Data Provider (Alpha Vantage)',
      isMarketProvider: true,
    },
    {
      provider: 'TERTIARY_MARKET',
      defaultName: 'Tertiary Market Data Provider (Finnhub / GoldAPI)',
      isMarketProvider: true,
    },
  ];

  const results: PublicProviderKeyStatus[] = [];

  for (const def of definitions) {
    const resolved = await resolveProviderCredential(def.provider);
    const sec = secretMap.get(def.provider);
    const cfg = configMap.get(def.provider);

    const enabled =
      def.provider === 'GROQ'
        ? Boolean((aiConfig?.aiEnabled ?? true) && (sec ? sec.enabled : true))
        : Boolean((cfg?.enabled ?? true) && (sec ? sec.enabled : true));

    results.push({
      provider: def.provider,
      displayName: cfg?.displayName ?? def.defaultName,
      isMarketProvider: def.isMarketProvider,
      configured: resolved.configured,
      keyCount:resolved.apiKeys?.length ?? (resolved.apiKey?1:0),
      source: resolved.source,
      enabled,
      priority: def.isMarketProvider ? (cfg?.priority ?? resolved.priority) : null,
      cacheTtlSeconds: def.isMarketProvider ? (cfg?.cacheTtlSeconds ?? 30) : null,
      maskedPreview: sec
        ? formatMaskedKeyPreview(sec.lastFour)
        : resolved.maskedPreview,
      encryptionVersion: sec?.encryptionVersion ?? null,
      connectionStatus: sec?.lastTestStatus ?? (resolved.configured ? 'CONFIGURED' : 'UNCONFIGURED'),
      lastTestedAt: sec?.lastTestedAt ? sec.lastTestedAt.toISOString() : null,
      lastSuccessfulAt:
        sec?.lastSuccessfulAt?.toISOString() ?? cfg?.lastSuccessAt?.toISOString() ?? null,
      lastError: sec?.lastError ?? cfg?.lastErrorMessage ?? null,
      updatedAt: sec?.updatedAt?.toISOString() ?? cfg?.updatedAt?.toISOString() ?? null,
    });
  }

  return results;
}

/**
 * Re-encrypts all stored `ProviderSecret` rows and `User.mfaSecretEncrypted` secrets inside
 * an atomic PostgreSQL transaction using fresh random 96-bit IVs and increments `encryptionVersion`.
 *
 * Supports actual `APP_ENCRYPTION_KEY` master key rotation:
 * - Decrypts existing ciphertexts using `newMasterKey` or `previousMasterKey` (defaulting to
 *   `APP_ENCRYPTION_KEY` and `APP_ENCRYPTION_KEY_PREVIOUS`).
 * - Re-encrypts all secrets under `newMasterKey` (or current `APP_ENCRYPTION_KEY`).
 * - Verifies every re-encrypted ciphertext can be decrypted solely with the new primary key
 *   before committing the database transaction.
 */
export async function rotateAllStoredSecrets(
  newMasterKeyOrOptions?:
    | string
    | {
        newMasterKey?: string;
        previousMasterKey?: string;
      }
): Promise<{
  rotatedCount: number;
  rotatedMfaSecretsCount: number;
}> {
  const newMasterKey =
    typeof newMasterKeyOrOptions === 'string'
      ? newMasterKeyOrOptions
      : newMasterKeyOrOptions?.newMasterKey;
  const previousMasterKey =
    typeof newMasterKeyOrOptions === 'object'
      ? newMasterKeyOrOptions?.previousMasterKey
      : undefined;

  const [secrets, mfaUsers] = await Promise.all([
    prisma.providerSecret.findMany(),
    prisma.user.findMany({
      where: { mfaSecretEncrypted: { not: null } },
      select: { id: true, mfaSecretEncrypted: true },
    }),
  ]);

  let rotatedCount = 0;
  let rotatedMfaSecretsCount = 0;

  await prisma.$transaction(async (tx) => {
    for (const s of secrets) {
      const plain = decryptSecret(s.encryptedValue, newMasterKey, previousMasterKey);
      const nextVersion = s.encryptionVersion + 1;
      const reencrypted = encryptSecret(plain, nextVersion, newMasterKey);

      // Strictly verify the new ciphertext decrypts cleanly with ONLY the new primary key
      const verifiedPlain = decryptSecret(reencrypted.encryptedValue, newMasterKey, '');
      if (verifiedPlain !== plain) {
        throw new Error(`Key rotation verification failed for provider ${s.provider}.`);
      }

      await tx.providerSecret.update({
        where: { id: s.id },
        data: {
          encryptedValue: reencrypted.encryptedValue,
          encryptionVersion: nextVersion,
        },
      });
      rotatedCount++;
    }

    for (const u of mfaUsers) {
      if (!u.mfaSecretEncrypted) continue;
      const plainTotp = decryptSecret(u.mfaSecretEncrypted, newMasterKey, previousMasterKey);
      const reencryptedTotp = encryptSecret(plainTotp, 2, newMasterKey);

      const verifiedTotp = decryptSecret(reencryptedTotp.encryptedValue, newMasterKey, '');
      if (verifiedTotp !== plainTotp) {
        throw new Error(`MFA secret rotation verification failed for user ${u.id}.`);
      }

      await tx.user.update({
        where: { id: u.id },
        data: {
          mfaSecretEncrypted: reencryptedTotp.encryptedValue,
        },
      });
      rotatedMfaSecretsCount++;
    }
  });

  await invalidateProviderAndVaultCaches();
  return { rotatedCount, rotatedMfaSecretsCount };
}
