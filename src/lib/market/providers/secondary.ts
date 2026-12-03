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

const ALPHA_VANTAGE_URL = 'https://www.alphavantage.co/query';

const AV_INTERVAL_MAP: Record<Timeframe, { fn: string; interval?: string }> = {
  M1: { fn: 'FX_INTRADAY', interval: '1min' },
  M5: { fn: 'FX_INTRADAY', interval: '5min' },
  M15: { fn: 'FX_INTRADAY', interval: '15min' },
  M30: { fn: 'FX_INTRADAY', interval: '30min' },
  H1: { fn: 'FX_INTRADAY', interval: '60min' },
  H4: { fn: 'FX_INTRADAY', interval: '60min' },
  D1: { fn: 'FX_DAILY' },
  W1: { fn: 'FX_WEEKLY' },
};

export class SecondaryMarketProvider implements MarketDataProvider {
  public readonly id = 'secondary' as const;
  public readonly name = 'Alpha Vantage FX (Backup #1)';
  public readonly priority = 2;
  public readonly isDemo = false;

  private cachedVaultConfigured = false;

  private getApiKey(): string {
    return getServerEnv().SECONDARY_MARKET_API_KEY.trim();
  }

  private async resolveActiveKey(): Promise<string> {
    try {
      const resolved = await resolveProviderCredential('SECONDARY_MARKET');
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
    return this.cachedVaultConfigured || (key.length > 5 && key !== 'your_secondary_api_key');
  }

  async isConfiguredAsync(): Promise<boolean> {
    const key = await this.resolveActiveKey();
    return key.length > 5 && key !== 'your_secondary_api_key';
  }

  validateSymbolAndTimeframe(symbol: string, timeframe: Timeframe): boolean {
    return (symbol === 'XAU/USD' || symbol === 'XAUUSD') && TIMEFRAMES.includes(timeframe);
  }

  async getCandles(
    timeframe: Timeframe,
    limit = 250
  ): Promise<{ candles: OHLCVCandle[]; rateLimitRemaining?: number | null }> {
    const activeApiKey = await this.resolveActiveKey();
    if (!activeApiKey || activeApiKey.length <= 5 || activeApiKey === 'your_secondary_api_key') {
      throw new ProviderRequestError('Secondary market provider API key is not configured.', {
        isTransient: false,
      });
    }

    const mapping = AV_INTERVAL_MAP[timeframe];
    const url = new URL(ALPHA_VANTAGE_URL);
    url.searchParams.set('function', mapping.fn);
    url.searchParams.set('from_symbol', 'XAU');
    url.searchParams.set('to_symbol', 'USD');
    if (mapping.interval) {
      url.searchParams.set('interval', mapping.interval);
      url.searchParams.set('outputsize', 'full');
    }
    url.searchParams.set('apikey', activeApiKey);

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
        throw new ProviderRequestError('Secondary provider HTTP 429 rate limit.', {
          statusCode: 429,
          isRateLimit: true,
          retryAfterMs: retryAfterMs ?? 60_000,
        });
      }

      if (!response.ok) {
        throw new ProviderRequestError(`Secondary provider HTTP ${response.status}`, {
          statusCode: response.status,
        });
      }

      const payload = (await response.json()) as Record<string, unknown>;
      if (payload['Note'] || payload['Information']) {
        throw new ProviderRequestError(
          String(payload['Note'] || payload['Information'] || 'Alpha Vantage rate limit reached'),
          { statusCode: 429, isRateLimit: true, retryAfterMs: 60_000 }
        );
      }
      if (payload['Error Message']) {
        throw new ProviderRequestError(String(payload['Error Message']), {
          isTransient: false,
        });
      }

      const seriesKey = Object.keys(payload).find((k) => k.startsWith('Time Series'));
      const seriesObj = seriesKey
        ? (payload[seriesKey] as Record<string, Record<string, string>>)
        : null;

      if (!seriesObj) {
        throw new ProviderRequestError('Secondary provider returned empty time series.', {
          isTransient: true,
        });
      }

      const rawRows = Object.entries(seriesObj).map(([datetime, bar]) => ({
        time: datetime,
        open: bar['1. open'] ?? '0',
        high: bar['2. high'] ?? '0',
        low: bar['3. low'] ?? '0',
        close: bar['4. close'] ?? '0',
      }));

      const normalized = normalizeAndValidateCandles(rawRows, timeframe);
      const sliced = normalized.slice(-limit);
      if (sliced.length < 20) {
        throw new ProviderRequestError('Secondary provider returned insufficient candles.', {
          isTransient: true,
        });
      }

      return { candles: sliced, rateLimitRemaining: null };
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
