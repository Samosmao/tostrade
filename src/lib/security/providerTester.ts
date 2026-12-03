import { ManagedProviderId } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { recordProviderOutcome, resolveProviderCredential } from './secretVault';
import { redactSecrets } from './sanitize';
import { chatCompletionsUrl } from '@/lib/ai/groqService';

export interface ProviderTestResult {
  provider: ManagedProviderId;
  success: boolean;
  statusLabel: 'CONNECTED' | 'INVALID_KEY' | 'RATE_LIMITED' | 'UNCONFIGURED' | 'NETWORK_ERROR';
  latencyMs: number;
  message: string;
}

/**
 * Executes a real, server-side connection test against the target provider API.
 * Never returns or logs the API key. Updates `lastTestedAt` and `lastTestStatus` in PostgreSQL.
 */
export async function testProviderConnectionServerSide(params: {
  provider: ManagedProviderId;
  candidateApiKey?: string;
}): Promise<ProviderTestResult> {
  const { provider, candidateApiKey } = params;
  const startedAt = performance.now();

  const resolved = await resolveProviderCredential(provider);
  const apiKey = (candidateApiKey?.trim() || resolved.apiKey || '').trim();

  if (!apiKey || apiKey.length < 4 || apiKey.startsWith('your_')) {
    const res: ProviderTestResult = {
      provider,
      success: false,
      statusLabel: 'UNCONFIGURED',
      latencyMs: 0,
      message: 'No valid API key is configured for this provider.',
    };
    await recordProviderOutcome({
      provider,
      success: false,
      statusLabel: 'UNCONFIGURED',
      errorMessage: res.message,
      isTest: true,
    });
    return res;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 9000);

  try {
    if (provider === 'GROQ') {
      const aiConfig = await prisma.aIConfiguration
        .findUnique({ where: { id: 'default' } })
        .catch(() => null);
      const model = aiConfig?.modelId ?? 'openai/gpt-oss-120b';

      // Several keys may be stored ("k1,k2"): test each one, report per key, pass if any key works.
      const keys = candidateApiKey?.trim()
        ? candidateApiKey.split(/[\s,;]+/).map((k) => k.trim()).filter((k) => k.length >= 4)
        : resolved.apiKeys?.length ? resolved.apiKeys : [apiKey];
      const perKey: string[] = [];
      let response: Response | null = null;
      let firstOk: Response | null = null;
      for (const [i, key] of keys.entries()) {
        const t0 = performance.now();
        const r = await fetch(chatCompletionsUrl(aiConfig?.baseUrl), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${key}`,
          },
          body: JSON.stringify({
            model,
            temperature: 0,
            max_tokens: 12,
            messages: [{ role: 'user', content: 'Reply with OK' }],
          }),
          signal: controller.signal,
          cache: 'no-store',
        });
        const ms = Math.round(performance.now() - t0);
        perKey.push(`key ${i + 1}: ${r.ok ? `ok ${ms} ms` : r.status === 429 ? 'rate limited' : r.status === 401 || r.status === 403 ? 'rejected' : `HTTP ${r.status}`}`);
        if (r.ok && !firstOk) firstOk = r;
        response = response ?? r;
        if (r.ok) break;
      }
      // The outcome below is judged on the best answer: a working key wins over a limited or rejected one.
      response = firstOk ?? response!;
      const keyNote = keys.length > 1 ? ` · ${perKey.join(' · ')}` : '';

      const latencyMs = Math.round(performance.now() - startedAt);

      if (response.status === 401 || response.status === 403) {
        const res: ProviderTestResult = {
          provider,
          success: false,
          statusLabel: 'INVALID_KEY',
          latencyMs,
          message: `AI provider rejected credentials (HTTP ${response.status}).${keyNote}`,
        };
        await recordProviderOutcome({
          provider,
          success: false,
          statusLabel: 'INVALID_KEY',
          errorMessage: res.message,
          isTest: true,
        });
        return res;
      }

      if (response.status === 429) {
        const res: ProviderTestResult = {
          provider,
          success: false,
          statusLabel: 'RATE_LIMITED',
          latencyMs,
          message: `AI provider returned HTTP 429 (rate limit exceeded).${keyNote}`,
        };
        await recordProviderOutcome({
          provider,
          success: false,
          statusLabel: 'RATE_LIMITED',
          errorMessage: res.message,
          isTest: true,
        });
        return res;
      }

      if (!response.ok) {
        throw new Error(`AI provider returned HTTP ${response.status}`);
      }

      const res: ProviderTestResult = {
        provider,
        success: true,
        statusLabel: 'CONNECTED',
        latencyMs,
        message: `Connected to Groq LPU (${model}) in ${latencyMs}ms.${keyNote}`,
      };
      await recordProviderOutcome({
        provider,
        success: true,
        statusLabel: 'CONNECTED',
        isTest: true,
      });
      return res;
    }

    if (provider === 'TWELVE_DATA') {
      const baseUrl = resolved.baseUrl ?? 'https://api.twelvedata.com';
      const url = new URL('/time_series', baseUrl);
      url.searchParams.set('symbol', 'XAU/USD');
      url.searchParams.set('interval', '15min');
      url.searchParams.set('outputsize', '5');
      url.searchParams.set('apikey', apiKey);

      const response = await fetch(url.toString(), {
        method: 'GET',
        signal: controller.signal,
        cache: 'no-store',
      });
      const latencyMs = Math.round(performance.now() - startedAt);
      const data = (await response.json().catch(() => ({}))) as {
        status?: string;
        code?: number;
        message?: string;
        values?: unknown[];
      };

      if (response.status === 429 || data.code === 429) {
        const res: ProviderTestResult = {
          provider,
          success: false,
          statusLabel: 'RATE_LIMITED',
          latencyMs,
          message: 'Twelve Data rate limit reached (HTTP 429).',
        };
        await recordProviderOutcome({
          provider,
          success: false,
          statusLabel: 'RATE_LIMITED',
          errorMessage: res.message,
          isTest: true,
        });
        return res;
      }

      if (
        response.status === 401 ||
        response.status === 403 ||
        data.code === 401 ||
        data.code === 403 ||
        data.status === 'error'
      ) {
        const safeMsg = redactSecrets(data.message ?? `HTTP ${response.status}`);
        const res: ProviderTestResult = {
          provider,
          success: false,
          statusLabel: 'INVALID_KEY',
          latencyMs,
          message: `Twelve Data rejected test: ${safeMsg}`,
        };
        await recordProviderOutcome({
          provider,
          success: false,
          statusLabel: 'INVALID_KEY',
          errorMessage: res.message,
          isTest: true,
        });
        return res;
      }

      const res: ProviderTestResult = {
        provider,
        success: true,
        statusLabel: 'CONNECTED',
        latencyMs,
        message: `Twelve Data XAU/USD feed verified (${data.values?.length ?? 0} sample bars in ${latencyMs}ms).`,
      };
      await recordProviderOutcome({
        provider,
        success: true,
        statusLabel: 'CONNECTED',
        isTest: true,
      });
      return res;
    }

    if (provider === 'SECONDARY_MARKET') {
      const baseUrl = resolved.baseUrl ?? 'https://www.alphavantage.co';
      const url = new URL('/query', baseUrl);
      url.searchParams.set('function', 'CURRENCY_EXCHANGE_RATE');
      url.searchParams.set('from_currency', 'XAU');
      url.searchParams.set('to_currency', 'USD');
      url.searchParams.set('apikey', apiKey);

      const response = await fetch(url.toString(), {
        method: 'GET',
        signal: controller.signal,
        cache: 'no-store',
      });
      const latencyMs = Math.round(performance.now() - startedAt);
      const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;

      if (response.status === 429 || typeof data['Note'] === 'string') {
        const res: ProviderTestResult = {
          provider,
          success: false,
          statusLabel: 'RATE_LIMITED',
          latencyMs,
          message: 'Secondary Market Provider rate limit reached.',
        };
        await recordProviderOutcome({
          provider,
          success: false,
          statusLabel: 'RATE_LIMITED',
          errorMessage: res.message,
          isTest: true,
        });
        return res;
      }

      if (typeof data['Error Message'] === 'string' || !response.ok) {
        const res: ProviderTestResult = {
          provider,
          success: false,
          statusLabel: 'INVALID_KEY',
          latencyMs,
          message: redactSecrets(
            String(data['Error Message'] ?? `Secondary provider returned HTTP ${response.status}`)
          ),
        };
        await recordProviderOutcome({
          provider,
          success: false,
          statusLabel: 'INVALID_KEY',
          errorMessage: res.message,
          isTest: true,
        });
        return res;
      }

      const res: ProviderTestResult = {
        provider,
        success: true,
        statusLabel: 'CONNECTED',
        latencyMs,
        message: `Secondary Market Provider connection verified in ${latencyMs}ms.`,
      };
      await recordProviderOutcome({
        provider,
        success: true,
        statusLabel: 'CONNECTED',
        isTest: true,
      });
      return res;
    }

    // TERTIARY_MARKET
    const baseUrl = resolved.baseUrl ?? 'https://finnhub.io/api/v1';
    const nowSec = Math.floor(Date.now() / 1000);
    const url = new URL(`${baseUrl}/forex/candle`);
    url.searchParams.set('symbol', 'OANDA:XAU_USD');
    url.searchParams.set('resolution', '15');
    url.searchParams.set('from', String(nowSec - 7200));
    url.searchParams.set('to', String(nowSec));
    url.searchParams.set('token', apiKey);

    const response = await fetch(url.toString(), {
      method: 'GET',
      signal: controller.signal,
      cache: 'no-store',
    });
    const latencyMs = Math.round(performance.now() - startedAt);

    if (response.status === 429) {
      const res: ProviderTestResult = {
        provider,
        success: false,
        statusLabel: 'RATE_LIMITED',
        latencyMs,
        message: 'Tertiary Market Provider rate limit reached (HTTP 429).',
      };
      await recordProviderOutcome({
        provider,
        success: false,
        statusLabel: 'RATE_LIMITED',
        errorMessage: res.message,
        isTest: true,
      });
      return res;
    }

    if (response.status === 401 || response.status === 403 || !response.ok) {
      const res: ProviderTestResult = {
        provider,
        success: false,
        statusLabel: 'INVALID_KEY',
        latencyMs,
        message: `Tertiary Market Provider rejected credentials (HTTP ${response.status}).`,
      };
      await recordProviderOutcome({
        provider,
        success: false,
        statusLabel: 'INVALID_KEY',
        errorMessage: res.message,
        isTest: true,
      });
      return res;
    }

    const res: ProviderTestResult = {
      provider,
      success: true,
      statusLabel: 'CONNECTED',
      latencyMs,
      message: `Tertiary Market Provider connection verified in ${latencyMs}ms.`,
    };
    await recordProviderOutcome({
      provider,
      success: true,
      statusLabel: 'CONNECTED',
      isTest: true,
    });
    return res;
  } catch (err) {
    const latencyMs = Math.round(performance.now() - startedAt);
    const safeMsg = redactSecrets(err instanceof Error ? err.message : String(err));
    const res: ProviderTestResult = {
      provider,
      success: false,
      statusLabel: 'NETWORK_ERROR',
      latencyMs,
      message: `Connection test failed: ${safeMsg}`,
    };
    await recordProviderOutcome({
      provider,
      success: false,
      statusLabel: 'NETWORK_ERROR',
      errorMessage: res.message,
      isTest: true,
    });
    return res;
  } finally {
    clearTimeout(timeoutId);
  }
}
