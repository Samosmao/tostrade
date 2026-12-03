import {getTwelveDataDataset} from './twelveDataLive';
import {getBinanceDataset} from './binanceLive';
import {getDeskDataset} from './deskFeed';
import {DEFAULT_SYMBOL,isDeskSymbol} from './symbols';
import {
  MarketDatasetResponse,
  ProviderHealthStatus,
  ProviderId,
  TIMEFRAME_METADATA,
  Timeframe,
} from '@/types/market';
import { prisma } from '@/lib/db/prisma';
import { resolveProviderCredential } from '@/lib/security/secretVault';
import { getCacheTtlForTimeframe, sharedMarketCache } from './cache';
import { evaluateDataFreshness, getXauusdMarketStatus } from './calendar';
import { ProviderCircuitBreaker, executeWithRetry } from './circuitBreaker';
import { MarketDataProvider, deriveQuoteFromCandles } from './providers/base';
import { TwelveDataProvider } from './providers/twelveData';
import { safeLog } from '../security/sanitize';

export class DataUnavailableError extends Error {
  public readonly providerErrors: Record<string, string>;
  public readonly providerHealth: ProviderHealthStatus[];

  constructor(
    message: string,
    providerErrors: Record<string, string>,
    providerHealth: ProviderHealthStatus[]
  ) {
    super(message);
    this.name = 'DataUnavailableError';
    this.providerErrors = providerErrors;
    this.providerHealth = providerHealth;
  }
}

export class MarketDataProviderManager {
  private providers: MarketDataProvider[];
  private breakers = new Map<ProviderId, ProviderCircuitBreaker>();
  private lastActiveProviderId: ProviderId | null = null;
  private isCustomTestInstance: boolean;
  private lastKnownConfigured = new Map<ProviderId, boolean>();

  constructor(customProviders?: MarketDataProvider[]) {
    this.isCustomTestInstance = Boolean(customProviders);
    this.providers = customProviders ?? [
      new TwelveDataProvider(),

    ];

    for (const p of this.providers) {
      this.breakers.set(
        p.id,
        new ProviderCircuitBreaker(p.id, p.name, p.priority, p.isDemo, 2, 45_000)
      );
    }
  }

  getHealthStatuses(): ProviderHealthStatus[] {
    return this.providers.map((p) => {
      const breaker = this.breakers.get(p.id)!;
      const isConfigured = this.isCustomTestInstance
        ? p.isConfigured()
        : (this.lastKnownConfigured.get(p.id) ?? p.isConfigured());
      return breaker.getStatus(isConfigured);
    });
  }

  async getHealthStatusesAsync(): Promise<ProviderHealthStatus[]> {
    if (!this.isCustomTestInstance) {
      for (const p of this.providers) {
        const configured = p.isConfiguredAsync
          ? await p.isConfiguredAsync()
          : p.isConfigured();
        this.lastKnownConfigured.set(p.id, configured);
      }
    }
    return this.getHealthStatuses();
  }

  resetCircuitBreakers(): void {
    for (const breaker of this.breakers.values()) {
      breaker.reset();
    }
  }

  /**
   * Retrieves a coherent market dataset (candles + quote + market status + health)
   * from the highest-priority healthy provider.
   * Never mixes candles from different providers.
   */
  async getMarketDataset(options: {
    symbol?: string;
    timeframe: Timeframe;
    limit?: number;
    preferredProvider?: ProviderId;
    allowDemoFallback?: boolean;
    forceRefresh?: boolean;
  }): Promise<MarketDatasetResponse> {
    // Every fallback below serves gold only. Bitcoin comes from Binance or not at all, so a
    // feed outage can never put gold candles on a bitcoin chart.
    if (!this.isCustomTestInstance && isDeskSymbol(options.symbol) && options.symbol !== DEFAULT_SYMBOL) {
      return getDeskDataset(options);
    }
    if (
      !this.isCustomTestInstance &&
      (!options.preferredProvider || options.preferredProvider === 'binance')
    ) {
      try {
        // The desk feed: the broker's own prices when connected, the Binance contract otherwise.
        return options.preferredProvider === 'binance' ? await getBinanceDataset(options) : await getDeskDataset(options);
      } catch (err) {
        if (options.preferredProvider === 'binance') {
          throw err;
        }
        // Binance unreachable: fall back to Twelve Data if a key is configured.
      }
    }
    if (
      !this.isCustomTestInstance &&
      (!options.preferredProvider || options.preferredProvider === 'twelvedata')
    ) {
      try {
        return await getTwelveDataDataset(options);
      } catch (err) {
        if (options.allowDemoFallback === false) {
          throw err;
        }
        // Fall through to configured fallback chain (secondary/tertiary/demo)
      }
    }
    const {
      timeframe,
      limit = TIMEFRAME_METADATA[timeframe].defaultBars,
      preferredProvider,
      allowDemoFallback = true,
      forceRefresh = false,
    } = options;

    let effectiveAllowDemo = allowDemoFallback;
    let autoFallbackEnabled = true;
    const dynamicPriority = new Map<ProviderId, number>();

    if (!this.isCustomTestInstance) {
      try {
        const [sysSetting, tdCred, secCred, terCred] = await Promise.all([
          prisma.systemSetting.findUnique({ where: { id: 'default' } }),
          resolveProviderCredential('TWELVE_DATA'),
          resolveProviderCredential('SECONDARY_MARKET'),
          resolveProviderCredential('TERTIARY_MARKET'),
        ]);

        if (sysSetting) {
          if (sysSetting.strictLiveOnlyMode) {
            effectiveAllowDemo = false;
          }
          autoFallbackEnabled = sysSetting.autoFallbackEnabled;
        }

        dynamicPriority.set('twelvedata', tdCred.priority);
        dynamicPriority.set('secondary', secCred.priority);
        dynamicPriority.set('tertiary', terCred.priority);
        dynamicPriority.set('demo', 99);

        this.lastKnownConfigured.set('twelvedata', Boolean(tdCred.enabled && tdCred.configured));
        this.lastKnownConfigured.set('secondary', Boolean(secCred.enabled && secCred.configured));
        this.lastKnownConfigured.set('tertiary', Boolean(terCred.enabled && terCred.configured));
        this.lastKnownConfigured.set('demo', effectiveAllowDemo);
      } catch {
        // Fallback to local defaults if DB is unreachable in isolated unit test
      }
    }

    const cacheKey = `market:XAUUSD:${timeframe}:${limit}:${preferredProvider ?? 'auto'}:${effectiveAllowDemo ? 'demoOk' : 'liveOnly'}`;
    const ttlMs = getCacheTtlForTimeframe(timeframe);

    return sharedMarketCache.getOrFetch(
      cacheKey,
      ttlMs,
      async () => {
        const orderedProviders = this.getOrderedCandidateProviders(
          timeframe,
          preferredProvider,
          effectiveAllowDemo,
          dynamicPriority,
          autoFallbackEnabled
        );

        const providerErrors: Record<string, string> = {};

        for (const provider of orderedProviders) {
          const breaker = this.breakers.get(provider.id)!;

          const isConfigured = this.isCustomTestInstance
            ? provider.isConfigured()
            : provider.isConfiguredAsync
              ? await provider.isConfiguredAsync()
              : provider.isConfigured();

          this.lastKnownConfigured.set(provider.id, isConfigured);

          if (!isConfigured) {
            providerErrors[provider.id] = 'Provider credentials not configured or disabled.';
            continue;
          }

          if (!provider.validateSymbolAndTimeframe('XAU/USD', timeframe)) {
            providerErrors[provider.id] = `Unsupported symbol/timeframe: XAU/USD ${timeframe}`;
            continue;
          }

          if (!breaker.canAttempt()) {
            providerErrors[provider.id] = 'Circuit breaker OPEN (provider on cooldown).';
            continue;
          }

          const startTime = performance.now();
          try {
            const { candles, rateLimitRemaining } = await executeWithRetry(
              () => provider.getCandles(timeframe, limit),
              { maxRetries: provider.isDemo ? 0 : 1, baseDelayMs: 200 }
            );

            // Coherently derive or fetch quote from the SAME winning provider
            const quote = deriveQuoteFromCandles(
              candles,
              provider.id,
              provider.name,
              provider.isDemo,
              timeframe
            );

            const latencyMs = performance.now() - startTime;
            breaker.recordSuccess(latencyMs, rateLimitRemaining);

            if (this.lastActiveProviderId && this.lastActiveProviderId !== provider.id) {
              safeLog(
                'info',
                'ProviderManager',
                `Provider switched from ${this.lastActiveProviderId} to ${provider.id} for XAU/USD ${timeframe}. Coherent dataset reloaded.`
              );
            }
            this.lastActiveProviderId = provider.id;

            const latestCandle = candles[candles.length - 1]!;
            const freshness = evaluateDataFreshness(latestCandle.time, timeframe);

            return {
              symbol: 'XAU/USD',
              timeframe,
              candles,
              quote,
              marketStatus: getXauusdMarketStatus(),
              provider: provider.id,
              providerName: provider.name,
              isDemo: provider.isDemo,
              isStale: freshness.isStale,
              fetchedAt: Date.now(),
              providerHealth: this.getHealthStatuses(),
            };
          } catch (err) {
            breaker.recordFailure(err);
            const msg = err instanceof Error ? err.message : String(err);
            providerErrors[provider.id] = msg;
            safeLog(
              'warn',
              'ProviderManager',
              `Provider ${provider.id} failed for ${timeframe}: ${msg}`
            );
          }
        }

        throw new DataUnavailableError(
          'DATA UNAVAILABLE: All configured market data providers failed or are unavailable.',
          providerErrors,
          this.getHealthStatuses()
        );
      },
      forceRefresh
    );
  }

  private getOrderedCandidateProviders(
    _timeframe: Timeframe,
    preferredProvider?: ProviderId,
    allowDemoFallback = true,
    dynamicPriority?: Map<ProviderId, number>,
    autoFallbackEnabled = true
  ): MarketDataProvider[] {
    let candidates = [...this.providers].sort((a, b) => {
      const prioA = dynamicPriority?.get(a.id) ?? a.priority;
      const prioB = dynamicPriority?.get(b.id) ?? b.priority;
      return prioA - prioB;
    });

    if (!allowDemoFallback) {
      candidates = candidates.filter((p) => !p.isDemo);
    }

    if (preferredProvider) {
      const preferred = candidates.find((p) => p.id === preferredProvider);
      if (preferred) {
        if (!autoFallbackEnabled) {
          return [preferred];
        }
        candidates = [preferred, ...candidates.filter((p) => p.id !== preferredProvider)];
      }
    } else if (!autoFallbackEnabled && candidates.length > 0) {
      const liveCandidates = candidates.filter((p) => !p.isDemo);
      if (liveCandidates.length > 0) {
        return allowDemoFallback
          ? [liveCandidates[0]!, ...candidates.filter((p) => p.isDemo)]
          : [liveCandidates[0]!];
      }
    }

    return candidates;
  }
}

export const defaultProviderManager = new MarketDataProviderManager();
