import { getServerEnv } from '@/lib/env';
import { recordProviderOutcome, resolveProviderCredential } from '@/lib/security/secretVault';
import {
  MarketQuote,
  MarketStatus,
  OHLCVCandle,
  TIMEFRAME_METADATA,
  TIMEFRAMES,
  Timeframe,
} from '@/types/market';
import { ProviderRequestError, parseRetryAfterHeader } from '../circuitBreaker';
import {
  MarketDataProvider,
  deriveQuoteFromCandles,
  getStandardMarketStatus,
  normalizeAndValidateCandles,
  parseUtcTimestampSeconds,
  roundGoldPrice,
} from './base';
import { evaluateDataFreshness } from '../calendar';

const TWELVE_DATA_BASE_URL = 'https://api.twelvedata.com';

interface TwelveDataTimeSeriesResponse {
  status?: string;
  code?: number;
  message?: string;
  meta?: {
    symbol?: string;
    interval?: string;
    currency_base?: string;
    currency_quote?: string;
    type?: string;
  };
  values?: Array<{
    datetime: string;
    open: string;
    high: string;
    low: string;
    close: string;
    volume?: string;
  }>;
}

interface TwelveDataQuoteResponse {
  status?: string;
  code?: number;
  message?: string;
  symbol?: string;
  open?: string;
  high?: string;
  low?: string;
  close?: string;
  previous_close?: string;
  change?: string;
  percent_change?: string;
  timestamp?: number;
  datetime?: string;
}

export class TwelveDataProvider implements MarketDataProvider {
  public readonly id = 'twelvedata' as const;
  public readonly name = 'Twelve Data (XAU/USD Primary)';
  public readonly priority = 1;
  public readonly isDemo = false;

  private cachedVaultConfigured = false;

  private getApiKey(): string {
    return getServerEnv().TWELVE_DATA_API_KEY.trim();
  }

  private async resolveActiveKey(): Promise<string> {
    try {
      const resolved = await resolveProviderCredential('TWELVE_DATA');
      this.cachedVaultConfigured = resolved.configured && resolved.enabled;
      if (resolved.enabled && resolved.apiKey) {
        return resolved.apiKey;
      }
    } catch {
      // Fallback to env if DB not reachable in isolated unit test
    }
    return this.getApiKey();
  }

  isConfigured(): boolean {
    const key = this.getApiKey();
    return this.cachedVaultConfigured || (key.length > 5 && key !== 'your_twelve_data_api_key');
  }

  async isConfiguredAsync(): Promise<boolean> {
    const key = await this.resolveActiveKey();
    return key.length > 5 && key !== 'your_twelve_data_api_key';
  }

  validateSymbolAndTimeframe(symbol: string, timeframe: Timeframe): boolean {
    return (symbol === 'XAU/USD' || symbol === 'XAUUSD') && TIMEFRAMES.includes(timeframe);
  }

  async getCandles(
    timeframe: Timeframe,
    limit = 250
  ): Promise<{ candles: OHLCVCandle[]; rateLimitRemaining?: number | null }> {
    const activeApiKey = await this.resolveActiveKey();
    if (!activeApiKey || activeApiKey.length <= 5 || activeApiKey === 'your_twelve_data_api_key') {
      throw new ProviderRequestError('Twelve Data API key is not configured.', {
        isTransient: false,
      });
    }

    const meta = TIMEFRAME_METADATA[timeframe];
    const outputsize = Math.min(Math.max(limit, 50), 500);
    const url = new URL(`${TWELVE_DATA_BASE_URL}/time_series`);
    url.searchParams.set('symbol', 'XAU/USD');
    url.searchParams.set('interval', meta.twelveDataInterval);
    url.searchParams.set('outputsize', String(outputsize));
    url.searchParams.set('timezone', 'UTC');
    url.searchParams.set('apikey', activeApiKey);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);

    try {
      const response = await fetch(url.toString(), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
        cache: 'no-store',
      });

      const retryAfterMs = parseRetryAfterHeader(response.headers.get('retry-after'));
      const creditsLeftHeader = response.headers.get('api-credits-left');
      const rateLimitRemaining = creditsLeftHeader ? Number(creditsLeftHeader) : null;

      if (response.status === 429) {
        throw new ProviderRequestError('Twelve Data HTTP 429 rate limit exceeded.', {
          statusCode: 429,
          isRateLimit: true,
          retryAfterMs: retryAfterMs ?? 60_000,
        });
      }

      if (!response.ok) {
        throw new ProviderRequestError(
          `Twelve Data HTTP ${response.status} error fetching candles.`,
          {
            statusCode: response.status,
            isTransient: response.status >= 500,
          }
        );
      }

      const data = (await response.json()) as TwelveDataTimeSeriesResponse;

      if (data.status === 'error' || data.code) {
        const is429 = data.code === 429 || (data.message ?? '').toLowerCase().includes('limit');
        throw new ProviderRequestError(
          data.message || `Twelve Data API error (code ${data.code ?? 'unknown'})`,
          {
            statusCode: data.code,
            isRateLimit: is429,
            retryAfterMs: is429 ? 60_000 : undefined,
            isTransient: !is429 && data.code !== 401 && data.code !== 403,
          }
        );
      }

      if (!Array.isArray(data.values) || data.values.length === 0) {
        throw new ProviderRequestError('Twelve Data returned empty candle series for XAU/USD.', {
          isTransient: true,
        });
      }

      const candles = normalizeAndValidateCandles(
        data.values.map((v) => ({
          time: v.datetime,
          open: v.open,
          high: v.high,
          low: v.low,
          close: v.close,
          volume: v.volume,
        })),
        timeframe
      );

      if (candles.length < 20) {
        throw new ProviderRequestError(
          `Insufficient valid candles from Twelve Data (${candles.length}).`,
          { isTransient: true }
        );
      }

      const latest = candles[candles.length - 1]!;
      const freshness = evaluateDataFreshness(latest.time, timeframe);
      if (freshness.isStale) {
        throw new ProviderRequestError(
          `Twelve Data candle feed is excessively stale (age: ${freshness.ageSeconds}s).`,
          { isTransient: true }
        );
      }

      void recordProviderOutcome({
        provider: 'TWELVE_DATA',
        success: true,
        statusLabel: 'CONNECTED',
      });

      return {
        candles,
        rateLimitRemaining: Number.isFinite(rateLimitRemaining) ? rateLimitRemaining : null,
      };
    } catch (err) {
      void recordProviderOutcome({
        provider: 'TWELVE_DATA',
        success: false,
        statusLabel: 'FAILED',
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      if (err instanceof ProviderRequestError) throw err;
      throw new ProviderRequestError(
        err instanceof Error ? `Twelve Data request failed: ${err.message}` : 'Twelve Data timeout',
        { isTransient: true }
      );
    } finally {
      clearTimeout(timeoutId);
    }
  }

  async getLatestQuote(timeframe: Timeframe = 'M15'): Promise<MarketQuote> {
    if (!this.isConfigured()) {
      throw new ProviderRequestError('Twelve Data API key is not configured.', {
        isTransient: false,
      });
    }

    const url = new URL(`${TWELVE_DATA_BASE_URL}/quote`);
    url.searchParams.set('symbol', 'XAU/USD');
    url.searchParams.set('apikey', this.getApiKey());

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 6000);

    try {
      const response = await fetch(url.toString(), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
        cache: 'no-store',
      });

      if (response.status === 429) {
        throw new ProviderRequestError('Twelve Data quote rate limit exceeded.', {
          statusCode: 429,
          isRateLimit: true,
          retryAfterMs: 60_000,
        });
      }

      if (!response.ok) {
        throw new ProviderRequestError(`Twelve Data quote HTTP ${response.status}`, {
          statusCode: response.status,
        });
      }

      const data = (await response.json()) as TwelveDataQuoteResponse;
      if (data.status === 'error' || !data.close) {
        const is429 = data.code === 429;
        throw new ProviderRequestError(data.message || 'Invalid Twelve Data quote payload', {
          statusCode: data.code,
          isRateLimit: is429,
        });
      }

      const price = roundGoldPrice(Number(data.close));
      const open = roundGoldPrice(Number(data.open || data.close));
      const high = roundGoldPrice(Number(data.high || data.close));
      const low = roundGoldPrice(Number(data.low || data.close));
      const previousClose = roundGoldPrice(Number(data.previous_close || data.open || data.close));
      const change = roundGoldPrice(Number(data.change ?? price - previousClose));
      const changePercent = Number(data.percent_change ?? 0);
      const timestamp = data.timestamp
        ? parseUtcTimestampSeconds(data.timestamp)
        : Math.floor(Date.now() / 1000);
      const freshness = evaluateDataFreshness(timestamp, timeframe);

      return {
        symbol: 'XAU/USD',
        price,
        bid: roundGoldPrice(price - 0.15),
        ask: roundGoldPrice(price + 0.15),
        open,
        high,
        low,
        previousClose,
        change,
        changePercent: Math.round(changePercent * 100) / 100,
        timestamp,
        provider: this.id,
        providerName: this.name,
        isDemo: false,
        isDelayed: freshness.freshnessStatus === 'DELAYED',
        freshnessStatus: freshness.freshnessStatus,
      };
    } catch {
      const { candles } = await this.getCandles(timeframe, 60);
      return deriveQuoteFromCandles(candles, this.id, this.name, false, timeframe);
    } finally {
      clearTimeout(timeoutId);
    }
  }

  getMarketStatus(): MarketStatus {
    return getStandardMarketStatus();
  }
}
