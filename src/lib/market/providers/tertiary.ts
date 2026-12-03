import { getServerEnv } from '@/lib/env';
import { recordProviderOutcome, resolveProviderCredential } from '@/lib/security/secretVault';
import { MarketQuote, MarketStatus, OHLCVCandle, TIMEFRAMES, Timeframe } from '@/types/market';
import { ProviderRequestError, parseRetryAfterHeader } from '../circuitBreaker';
import {
  MarketDataProvider,
  deriveQuoteFromCandles,
  getStandardMarketStatus,
  normalizeAndValidateCandles,
} from './base';

const FINNHUB_BASE_URL = 'https://finnhub.io/api/v1/forex/candle';

const FINNHUB_RES_MAP: Record<Timeframe, string> = {
  M1: '1',
  M5: '5',
  M15: '15',
  M30: '30',
  H1: '60',
  H4: '60',
  D1: 'D',
  W1: 'W',
};

export class TertiaryMarketProvider implements MarketDataProvider {
  public readonly id = 'tertiary' as const;
  public readonly name = 'Finnhub Bullion Feed (Backup #2)';
  public readonly priority = 3;
  public readonly isDemo = false;

  private cachedVaultConfigured = false;

  private getApiKey(): string {
    return getServerEnv().TERTIARY_MARKET_API_KEY.trim();
  }

  private async resolveActiveKey(): Promise<string> {
    try {
      const resolved = await resolveProviderCredential('TERTIARY_MARKET');
      this.cachedVaultConfigured = resolved.configured && resolved.enabled;
      if (resolved.enabled && resolved.apiKey) {
        return resolved.apiKey;
      }
    } catch {
      // Fallback
    }
    return this.getApiKey();
  }

  isConfigured(): boolean {
    const key = this.getApiKey();
    return this.cachedVaultConfigured || (key.length > 5 && key !== 'your_tertiary_api_key');
  }

  async isConfiguredAsync(): Promise<boolean> {
    const key = await this.resolveActiveKey();
    return key.length > 5 && key !== 'your_tertiary_api_key';
  }

  validateSymbolAndTimeframe(symbol: string, timeframe: Timeframe): boolean {
    return (symbol === 'XAU/USD' || symbol === 'XAUUSD') && TIMEFRAMES.includes(timeframe);
  }

  async getCandles(
    timeframe: Timeframe,
    limit = 250
  ): Promise<{ candles: OHLCVCandle[]; rateLimitRemaining?: number | null }> {
    const activeApiKey = await this.resolveActiveKey();
    if (!activeApiKey || activeApiKey.length <= 5 || activeApiKey === 'your_tertiary_api_key') {
      throw new ProviderRequestError('Tertiary market provider API key is not configured.', {
        isTransient: false,
      });
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const fromSec = nowSec - limit * 86400;
    const url = new URL(FINNHUB_BASE_URL);
    url.searchParams.set('symbol', 'OANDA:XAU_USD');
    url.searchParams.set('resolution', FINNHUB_RES_MAP[timeframe]);
    url.searchParams.set('from', String(fromSec));
    url.searchParams.set('to', String(nowSec));
    url.searchParams.set('token', activeApiKey);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);

    try {
      const response = await fetch(url.toString(), {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
        cache: 'no-store',
      });

      const retryAfterMs = parseRetryAfterHeader(response.headers.get('retry-after'));
      if (response.status === 429) {
        throw new ProviderRequestError('Tertiary provider HTTP 429 rate limit.', {
          statusCode: 429,
          isRateLimit: true,
          retryAfterMs: retryAfterMs ?? 60_000,
        });
      }

      if (!response.ok) {
        throw new ProviderRequestError(`Tertiary provider HTTP ${response.status}`, {
          statusCode: response.status,
        });
      }

      const data = (await response.json()) as {
        s?: string;
        t?: number[];
        o?: number[];
        h?: number[];
        l?: number[];
        c?: number[];
        v?: number[];
      };

      if (data.s !== 'ok' || !Array.isArray(data.t) || data.t.length === 0) {
        throw new ProviderRequestError('Tertiary provider returned no candle data.', {
          isTransient: true,
        });
      }

      const rawRows = data.t.map((time, idx) => ({
        time,
        open: data.o?.[idx] ?? 0,
        high: data.h?.[idx] ?? 0,
        low: data.l?.[idx] ?? 0,
        close: data.c?.[idx] ?? 0,
        volume: data.v?.[idx] ?? 0,
      }));

      const normalized = normalizeAndValidateCandles(rawRows, timeframe).slice(-limit);
      if (normalized.length < 20) {
        throw new ProviderRequestError('Tertiary provider returned insufficient candles.', {
          isTransient: true,
        });
      }

      return { candles: normalized, rateLimitRemaining: null };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  async getLatestQuote(timeframe: Timeframe = 'M15'): Promise<MarketQuote> {
    const { candles } = await this.getCandles(timeframe, 100);
    return deriveQuoteFromCandles(candles, this.id, this.name, false, timeframe);
  }

  getMarketStatus(): MarketStatus {
    return getStandardMarketStatus();
  }
}
