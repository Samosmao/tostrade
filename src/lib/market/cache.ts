import { MarketCacheAdapter } from '@/types/architecture';
import { Timeframe } from '@/types/market';

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

/**
 * Shared server-side TTL cache with in-flight request coalescing (deduplication).
 * Ensures multi-chart layouts or simultaneous requests do not trigger duplicate
 * upstream API calls.
 */
class InMemoryMarketCache implements MarketCacheAdapter {
  private store = new Map<string, CacheEntry<unknown>>();
  private inFlight = new Map<string, Promise<unknown>>();

  async get<T>(key: string): Promise<T | null> {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return entry.value as T;
  }

  async set<T>(key: string, value: T, ttlMs: number): Promise<void> {
    this.store.set(key, {
      value,
      expiresAt: Date.now() + ttlMs,
    });
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }

  async clear(): Promise<void> {
    this.store.clear();
    this.inFlight.clear();
  }

  /**
   * Coalesces concurrent identical requests so only a single upstream call executes.
   */
  async getOrFetch<T>(
    key: string,
    ttlMs: number,
    fetcher: () => Promise<T>,
    forceRefresh = false
  ): Promise<T> {
    if (!forceRefresh) {
      const cached = await this.get<T>(key);
      if (cached !== null) {
        return cached;
      }
    }

    const existingPromise = this.inFlight.get(key);
    if (existingPromise) {
      return existingPromise as Promise<T>;
    }

    const promise = (async () => {
      try {
        const result = await fetcher();
        await this.set(key, result, ttlMs);
        return result;
      } finally {
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, promise);
    return promise;
  }

  getStats(): { cachedKeys: number; inFlightRequests: number } {
    return {
      cachedKeys: this.store.size,
      inFlightRequests: this.inFlight.size,
    };
  }
}

export const sharedMarketCache = new InMemoryMarketCache();

export function getCacheTtlForTimeframe(timeframe: Timeframe): number {
  switch (timeframe) {
    case 'M1':
      return 12_000; // 12s
    case 'M5':
      return 20_000; // 20s
    case 'M15':
    case 'M30':
      return 30_000; // 30s
    case 'H1':
    case 'H4':
      return 45_000; // 45s
    case 'D1':
    case 'W1':
      return 120_000; // 2m
  }
}
