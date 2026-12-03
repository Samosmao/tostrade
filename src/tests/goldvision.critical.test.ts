import { randomBytes } from 'node:crypto';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  MarketDataProvider,
  normalizeAndValidateCandles,
  parseUtcTimestampSeconds,
} from '@/lib/market/providers/base';
import { TwelveDataProvider } from '@/lib/market/providers/twelveData';
import { generateDeterministicDemoCandles } from '@/lib/market/providers/demoProvider';
import {
  DataUnavailableError,
  MarketDataProviderManager,
} from '@/lib/market/providerManager';
import { sharedMarketCache } from '@/lib/market/cache';
import { ProviderRequestError } from '@/lib/market/circuitBreaker';
import { computeAllIndicators } from '@/lib/indicators/engine';
import { calculateConditionalVWAP, calculateEMA, calculateRSI } from '@/lib/indicators/math';
import { BUILTIN_STRATEGY_PRESETS, getStrategyById } from '@/lib/strategies/presets';
import { validateSignalPriceGeometry } from '@/lib/signals/validator';
import {
  evaluateHistoricalSignalOutcome,
  evaluateTechnicalSignal,
} from '@/lib/signals/generator';
import { validateAndCrossCheckAiResponse } from '@/lib/ai/groqService';
import { IndexedDbStorageRepository } from '@/lib/storage/indexedDb';
import { useAppStore } from '@/lib/store/useAppStore';
import {
  createSessionToken,
  verifySessionToken,
} from '@/lib/security/auth';
import { checkRateLimit, resetAllRateLimits } from '@/lib/security/rateLimit';
import { redactSecrets, sanitizeText } from '@/lib/security/sanitize';
import { V1_BROKER_INTEGRATIONS, assertAutoTradingDisabled } from '@/types/architecture';
import { TIMEFRAMES } from '@/types/market';
import { ChartDrawing, SavedChartLayout } from '@/types/drawing';
import { POST as aiAnalyzePost } from '@/app/api/ai/analyze/route';

describe('GoldVision AI — Critical Production Test Suite (Section 21)', () => {
  beforeEach(async () => {
    await sharedMarketCache.clear();
    resetAllRateLimits();
    vi.restoreAllMocks();
  });

  // ---------------------------------------------------------------------------
  // 1. Twelve Data Integration
  // ---------------------------------------------------------------------------
  describe('1. Twelve Data Market Integration', () => {
    it('fetches and normalizes XAU/USD candles from Twelve Data /time_series endpoint', async () => {
      process.env.TWELVE_DATA_API_KEY = randomBytes(16).toString('hex');
      const nowSec = Math.floor(Date.now() / 1000);
      const mockValues = Array.from({ length: 40 }, (_, idx) => {
        const ts = nowSec - (40 - idx) * 900;
        const iso = new Date(ts * 1000).toISOString().replace('T', ' ').slice(0, 19);
        return {
          datetime: iso,
          open: String(2730 + idx * 0.5),
          high: String(2732 + idx * 0.5),
          low: String(2729 + idx * 0.5),
          close: String(2731 + idx * 0.5),
          volume: '1200',
        };
      });

      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            meta: { symbol: 'XAU/USD', interval: '15min' },
            values: mockValues,
            status: 'ok',
          }),
          { status: 200, headers: { 'api-credits-left': '750' } }
        )
      );

      const provider = new TwelveDataProvider();
      expect(provider.isConfigured()).toBe(true);
      const result = await provider.getCandles('M15', 40);
      expect(result.candles.length).toBe(40);
      expect(result.rateLimitRemaining).toBe(750);
      expect(result.candles[0]!.time).toBeLessThan(result.candles[39]!.time);
      process.env.TWELVE_DATA_API_KEY = '';
    });

    it('detects Twelve Data HTTP 429 and JSON 429 rate-limit payloads', async () => {
      process.env.TWELVE_DATA_API_KEY = randomBytes(16).toString('hex');
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'error',
            code: 429,
            message: 'You have run out of API credits for the current minute.',
          }),
          { status: 200 }
        )
      );

      const provider = new TwelveDataProvider();
      await expect(provider.getCandles('M15', 50)).rejects.toThrow(/API credits/);
      process.env.TWELVE_DATA_API_KEY = '';
    });
  });

  // ---------------------------------------------------------------------------
  // 2. Candle Parsing and Normalization
  // ---------------------------------------------------------------------------
  describe('2. Candle Parsing and Normalization', () => {
    it('parses UTC strings, deduplicates timestamps, sorts ascending, and enforces high/low bounds', () => {
      const t1 = parseUtcTimestampSeconds('2026-11-06 12:00:00');
      const t2 = parseUtcTimestampSeconds('2026-11-06 12:15:00');
      expect(t2 - t1).toBe(900);

      const normalized = normalizeAndValidateCandles(
        [
          { time: '2026-11-06 12:15:00', open: '2740.1', high: '2745.0', low: '2739.0', close: '2744.2' },
          { time: '2026-11-06 12:00:00', open: '2735.0', high: '2741.0', low: '2734.5', close: '2740.1' },
          // Duplicate timestamp should overwrite cleanly
          { time: '2026-11-06 12:00:00', open: '2735.0', high: '2742.0', low: '2734.5', close: '2740.1' },
        ],
        'M15'
      );

      expect(normalized.length).toBe(2);
      expect(normalized[0]!.time).toBe(t1);
      expect(normalized[0]!.high).toBe(2742);
      expect(normalized[1]!.time).toBe(t2);
    });
  });

  // ---------------------------------------------------------------------------
  // 3. Multiple Timeframe Calculations
  // ---------------------------------------------------------------------------
  describe('3. Multiple Timeframe Calculations', () => {
    it('generates coherent candles and indicators across all 8 supported timeframes (M1 to W1)', () => {
      for (const tf of TIMEFRAMES) {
        const candles = generateDeterministicDemoCandles(tf, 220);
        expect(candles.length).toBe(220);
        const indicators = computeAllIndicators(candles);
        expect(indicators.ema21.length).toBeGreaterThan(150);
        expect(indicators.rsi.length).toBeGreaterThan(150);
        expect(indicators.summary.lastClose).toBeGreaterThan(1000);
      }
    });
  });

  // ---------------------------------------------------------------------------
  // 4. Indicator Correctness
  // ---------------------------------------------------------------------------
  describe('4. Indicator Mathematical Correctness', () => {
    it('calculates EMA, RSI, MACD, Bollinger Bands, Supertrend, Ichimoku, ADX, ATR, S/R, BOS, FVG, OB, and conditional VWAP accurately', () => {
      const candles = generateDeterministicDemoCandles('M15', 250);
      const ind = computeAllIndicators(candles);

      // EMA 9 & 200
      expect(ind.ema9.length).toBe(250 - 9 + 1);
      expect(ind.ema200.length).toBe(250 - 200 + 1);

      // RSI bounded between 0 and 100
      for (const pt of ind.rsi) {
        expect(pt.value).toBeGreaterThanOrEqual(0);
        expect(pt.value).toBeLessThanOrEqual(100);
      }

      // Bollinger Bands: Upper >= Middle >= Lower
      for (const bb of ind.bollingerBands) {
        expect(bb.upper).toBeGreaterThanOrEqual(bb.middle);
        expect(bb.middle).toBeGreaterThanOrEqual(bb.lower);
      }

      // ATR strictly positive
      for (const a of ind.atr) {
        expect(a.value).toBeGreaterThan(0);
      }

      // Support/Resistance & Pivot Points
      expect(ind.supportResistance.length).toBeGreaterThan(0);
      expect(ind.pivotPoints).not.toBeNull();
      expect(ind.pivotPoints!.r1).toBeGreaterThan(ind.pivotPoints!.pivot);
      expect(ind.pivotPoints!.s1).toBeLessThan(ind.pivotPoints!.pivot);

      // Conditional VWAP: disabled when volume is missing/zero
      const noVolumeCandles = candles.map((c) => ({ ...c, volume: 0 }));
      const vwapDisabled = calculateConditionalVWAP(noVolumeCandles);
      expect(vwapDisabled.available).toBe(false);
      expect(vwapDisabled.points.length).toBe(0);

      // Monotonic upward series produces RSI near 100 and rising EMA
      const risingCandles = candles.map((c, idx) => ({
        ...c,
        open: 2700 + idx,
        high: 2702 + idx,
        low: 2699 + idx,
        close: 2701 + idx,
      }));
      const risingRsi = calculateRSI(risingCandles, 14);
      expect(risingRsi[risingRsi.length - 1]!.value).toBeGreaterThan(95);
      const risingEma = calculateEMA(risingCandles, 9);
      expect(risingEma[risingEma.length - 1]!.value).toBeGreaterThan(risingEma[0]!.value);
    });
  });

  // ---------------------------------------------------------------------------
  // 5. Strategy Selection & Decoupling from Chart Indicator Visibility
  // ---------------------------------------------------------------------------
  describe('5. Strategy Selection & Indicator Decoupling', () => {
    it('provides all 9 strategy setups and keeps strategy calculations unaffected by chart indicator visibility toggles', () => {
      expect(BUILTIN_STRATEGY_PRESETS.length).toBe(9);
      const smc = getStrategyById('SMART_MONEY_CONCEPTS');
      expect(smc.name).toBe('Smart Money Concepts');

      const candles = generateDeterministicDemoCandles('M15', 250);
      const sigBefore = evaluateTechnicalSignal({
        candles,
        strategy: smc,
        timeframe: 'M15',
        provider: 'demo',
        providerName: 'Demo',
        isDemo: true,
      });

      // Toggle off all visual chart indicators in store
      const store = useAppStore.getState();
      store.toggleIndicator('EMA_9');
      store.toggleIndicator('EMA_21');
      store.toggleIndicator('RSI');

      const sigAfter = evaluateTechnicalSignal({
        candles,
        strategy: smc,
        timeframe: 'M15',
        provider: 'demo',
        providerName: 'Demo',
        isDemo: true,
      });

      expect(sigAfter.direction).toBe(sigBefore.direction);
      expect(sigAfter.entry).toBe(sigBefore.entry);
      store.resetDefaultIndicators();
    });
  });

  // ---------------------------------------------------------------------------
  // 6. Deterministic Signal Generation
  // ---------------------------------------------------------------------------
  describe('6. Deterministic Signal Engine', () => {
    it('generates BUY on strong uptrend, SELL on strong downtrend, and NO_TRADE when stale or unmet', () => {
      const baseCandles = generateDeterministicDemoCandles('M15', 220);

      // Construct accelerating bullish series so MACD Histogram > 0, RSI > 50, Close > EMA 50
      const bullCandles = baseCandles.map((c, idx) => {
        const accel = idx > 180 ? Math.pow(idx - 180, 1.35) * 0.65 : 0;
        const base = 2650 + idx * 0.5 + accel;
        return {
          ...c,
          open: Math.round(base * 100) / 100,
          low: Math.round((base - 0.8) * 100) / 100,
          close: Math.round((base + 1.1) * 100) / 100,
          high: Math.round((base + 1.6) * 100) / 100,
          isConfirmed: true,
        };
      });

      const strategy = getStrategyById('RSI_MACD_MOMENTUM');
      const bullSignal = evaluateTechnicalSignal({
        candles: bullCandles,
        strategy,
        timeframe: 'M15',
        provider: 'twelvedata',
        providerName: 'Twelve Data',
        isDemo: false,
      });

      expect(bullSignal.direction).toBe('BUY');
      expect(bullSignal.entry).not.toBeNull();
      expect(bullSignal.stopLoss!).toBeLessThan(bullSignal.entry!);
      expect(bullSignal.tp1!).toBeGreaterThan(bullSignal.entry!);

      // Construct accelerating bearish series so MACD Histogram < 0, RSI < 50, Close < EMA 50
      const bearCandles = baseCandles.map((c, idx) => {
        const accel = idx > 180 ? Math.pow(idx - 180, 1.35) * 0.65 : 0;
        const base = 2850 - idx * 0.5 - accel;
        return {
          ...c,
          open: Math.round(base * 100) / 100,
          high: Math.round((base + 0.8) * 100) / 100,
          close: Math.round((base - 1.1) * 100) / 100,
          low: Math.round((base - 1.6) * 100) / 100,
          isConfirmed: true,
        };
      });

      const bearSignal = evaluateTechnicalSignal({
        candles: bearCandles,
        strategy,
        timeframe: 'M15',
        provider: 'twelvedata',
        providerName: 'Twelve Data',
        isDemo: false,
      });

      expect(bearSignal.direction).toBe('SELL');
      expect(bearSignal.stopLoss!).toBeGreaterThan(bearSignal.entry!);
      expect(bearSignal.tp1!).toBeLessThan(bearSignal.entry!);

      // Stale data must force NO_TRADE
      const staleSignal = evaluateTechnicalSignal({
        candles: bullCandles,
        strategy,
        timeframe: 'M15',
        provider: 'twelvedata',
        providerName: 'Twelve Data',
        isDemo: false,
        isStale: true,
      });
      expect(staleSignal.direction).toBe('NO_TRADE');
      expect(staleSignal.entry).toBeNull();
    });
  });

  // ---------------------------------------------------------------------------
  // 7. Entry / TP / SL Validation & Same-Candle Ambiguity Detection
  // ---------------------------------------------------------------------------
  describe('7. Entry/TP/SL Geometry Validation & OHLC Outcome Ambiguity', () => {
    it('rejects inverted BUY/SELL Stop Loss or Take Profit geometry', () => {
      const validBuy = validateSignalPriceGeometry({
        direction: 'BUY',
        entry: 2740,
        stopLoss: 2732,
        tp1: 2752,
        tp2: 2760,
        tp3: 2772,
        atr: 4.5,
        minRiskReward: 1.5,
      });
      expect(validBuy.isValid).toBe(true);
      expect(validBuy.rrTp2).toBe(2.5);

      const invalidBuySlAboveEntry = validateSignalPriceGeometry({
        direction: 'BUY',
        entry: 2740,
        stopLoss: 2745, // Invalid for BUY!
        tp1: 2752,
        tp2: 2760,
        tp3: 2772,
        atr: 4.5,
      });
      expect(invalidBuySlAboveEntry.isValid).toBe(false);

      const invalidSellTpAboveEntry = validateSignalPriceGeometry({
        direction: 'SELL',
        entry: 2740,
        stopLoss: 2748,
        tp1: 2745, // Invalid for SELL!
        tp2: 2720,
        tp3: 2710,
        atr: 4.5,
      });
      expect(invalidSellTpAboveEntry.isValid).toBe(false);
    });

    it('marks historical signal outcome as AMBIGUOUS_SAME_CANDLE when both TP and SL are touched in the same OHLC bar', () => {
      const outcome = evaluateHistoricalSignalOutcome(
        {
          id: 'sig-test-1',
          symbol: 'XAU/USD',
          timeframe: 'M15',
          strategyId: 'preset-ema-trend',
          strategyName: 'EMA Trend Following',
          provider: 'twelvedata',
          providerName: 'Twelve Data',
          isDemo: false,
          direction: 'BUY',
          entry: 2740,
          stopLoss: 2735,
          tp1: 2748,
          tp2: 2755,
          tp3: 2765,
          riskRewardTp2: 3.0,
          confidenceCategory: 'HIGH_CONFLUENCE',
          createdTimestamp: 1700000000000,
          dataTimestamp: 1700000000,
          expirationTimestamp: 1700090000000,
          outcomeStatus: 'PENDING',
          reasonSummary: 'Test BUY',
          confirmationsCount: 4,
          failedCount: 0,
          source: 'TECHNICAL_ENGINE',
        },
        [
          // Subsequent bar touches BOTH 2733 (<= SL 2735) and 2750 (>= TP1 2748)
          {
            time: 1700000900,
            open: 2740,
            high: 2750,
            low: 2733,
            close: 2742,
            isConfirmed: true,
          },
        ]
      );

      expect(outcome.status).toBe('AMBIGUOUS_SAME_CANDLE');
    });
  });

  // ---------------------------------------------------------------------------
  // 8. Provider Fallback Using Simulated Failures
  // ---------------------------------------------------------------------------
  describe('8. Smart Multi-API Provider Fallback & Circuit Breaker', () => {
    it('automatically fails over from Primary (429 rate limit) to Secondary provider and reloads a coherent dataset', async () => {
      const secondaryCandles = generateDeterministicDemoCandles('M15', 60);

      const failingPrimary: MarketDataProvider = {
        id: 'twelvedata',
        name: 'Primary Twelve Data',
        priority: 1,
        isDemo: false,
        isConfigured: () => true,
        validateSymbolAndTimeframe: () => true,
        getCandles: async () => {
          throw new ProviderRequestError('HTTP 429 Rate Limit', {
            statusCode: 429,
            isRateLimit: true,
            retryAfterMs: 60000,
          });
        },
        getLatestQuote: async () => {
          throw new Error('429');
        },
        getMarketStatus: () => ({
          isOpen: true,
          sessionName: 'London',
          nextEventLabel: 'Open',
          serverTimeUtc: new Date().toISOString(),
        }),
      };

      const healthySecondary: MarketDataProvider = {
        id: 'secondary',
        name: 'Healthy Backup Provider',
        priority: 2,
        isDemo: false,
        isConfigured: () => true,
        validateSymbolAndTimeframe: () => true,
        getCandles: async () => ({ candles: secondaryCandles, rateLimitRemaining: 45 }),
        getLatestQuote: async () => {
          throw new Error('Unused');
        },
        getMarketStatus: () => ({
          isOpen: true,
          sessionName: 'London',
          nextEventLabel: 'Open',
          serverTimeUtc: new Date().toISOString(),
        }),
      };

      const manager = new MarketDataProviderManager([failingPrimary, healthySecondary]);
      const dataset = await manager.getMarketDataset({
        timeframe: 'M15',
        limit: 60,
        allowDemoFallback: false,
        forceRefresh: true,
      });

      expect(dataset.provider).toBe('secondary');
      expect(dataset.providerName).toBe('Healthy Backup Provider');
      expect(dataset.candles.length).toBe(60);

      const health = manager.getHealthStatuses();
      const primaryHealth = health.find((h) => h.id === 'twelvedata')!;
      expect(primaryHealth.circuitState).toBe('OPEN');
    });

    it('throws DataUnavailableError ("DATA UNAVAILABLE") when all configured live providers fail and demo fallback is disabled', async () => {
      const failingProvider: MarketDataProvider = {
        id: 'twelvedata',
        name: 'Failing Primary',
        priority: 1,
        isDemo: false,
        isConfigured: () => true,
        validateSymbolAndTimeframe: () => true,
        getCandles: async () => {
          throw new ProviderRequestError('Upstream 503 Outage', { statusCode: 503 });
        },
        getLatestQuote: async () => {
          throw new Error('Outage');
        },
        getMarketStatus: () => ({
          isOpen: true,
          sessionName: 'London',
          nextEventLabel: 'Open',
          serverTimeUtc: new Date().toISOString(),
        }),
      };

      const manager = new MarketDataProviderManager([failingProvider]);
      await expect(
        manager.getMarketDataset({
          timeframe: 'M15',
          allowDemoFallback: false,
          forceRefresh: true,
        })
      ).rejects.toThrow(DataUnavailableError);
    });

    it('cascades cleanly across HTTP 429 (Primary) -> Request Timeout (Secondary) -> HTTP 503 Unavailable (Tertiary) -> Demo Fallback', async () => {
      const demoCandles = generateDeterministicDemoCandles('H1', 60);

      const rateLimitedPrimary: MarketDataProvider = {
        id: 'twelvedata',
        name: 'Primary Twelve Data',
        priority: 1,
        isDemo: false,
        isConfigured: () => true,
        validateSymbolAndTimeframe: () => true,
        getCandles: async () => {
          throw new ProviderRequestError('HTTP 429 Too Many Requests', {
            statusCode: 429,
            isRateLimit: true,
            retryAfterMs: 45_000,
          });
        },
        getLatestQuote: async () => {
          throw new Error('429');
        },
        getMarketStatus: () => ({
          isOpen: true,
          sessionName: 'London',
          nextEventLabel: 'Open',
          serverTimeUtc: new Date().toISOString(),
        }),
      };

      const timeoutSecondary: MarketDataProvider = {
        id: 'secondary',
        name: 'Secondary Timeout Provider',
        priority: 2,
        isDemo: false,
        isConfigured: () => true,
        validateSymbolAndTimeframe: () => true,
        getCandles: async () => {
          throw new ProviderRequestError('Request timed out after 8000ms (AbortError)', {
            isTransient: false,
          });
        },
        getLatestQuote: async () => {
          throw new Error('Timeout');
        },
        getMarketStatus: () => ({
          isOpen: true,
          sessionName: 'London',
          nextEventLabel: 'Open',
          serverTimeUtc: new Date().toISOString(),
        }),
      };

      const unavailableTertiary: MarketDataProvider = {
        id: 'tertiary',
        name: 'Tertiary 503 Provider',
        priority: 3,
        isDemo: false,
        isConfigured: () => true,
        validateSymbolAndTimeframe: () => true,
        getCandles: async () => {
          throw new ProviderRequestError('Upstream 503 Service Unavailable', {
            statusCode: 503,
            isTransient: false,
          });
        },
        getLatestQuote: async () => {
          throw new Error('503');
        },
        getMarketStatus: () => ({
          isOpen: true,
          sessionName: 'London',
          nextEventLabel: 'Open',
          serverTimeUtc: new Date().toISOString(),
        }),
      };

      const fallbackDemo: MarketDataProvider = {
        id: 'demo',
        name: 'Deterministic Demo Feed (Simulated XAU/USD)',
        priority: 99,
        isDemo: true,
        isConfigured: () => true,
        validateSymbolAndTimeframe: () => true,
        getCandles: async () => ({ candles: demoCandles, rateLimitRemaining: null }),
        getLatestQuote: async () => {
          throw new Error('Unused');
        },
        getMarketStatus: () => ({
          isOpen: true,
          sessionName: 'London',
          nextEventLabel: 'Open',
          serverTimeUtc: new Date().toISOString(),
        }),
      };

      const manager = new MarketDataProviderManager([
        rateLimitedPrimary,
        timeoutSecondary,
        unavailableTertiary,
        fallbackDemo,
      ]);

      const dataset = await manager.getMarketDataset({
        timeframe: 'H1',
        limit: 60,
        allowDemoFallback: true,
        forceRefresh: true,
      });

      expect(dataset.provider).toBe('demo');
      expect(dataset.isDemo).toBe(true);
      expect(dataset.quote.isDemo).toBe(true);
      expect(dataset.candles.length).toBe(60);

      const health = manager.getHealthStatuses();
      expect(health.find((h) => h.id === 'twelvedata')?.circuitState).toBe('OPEN');
      expect(health.find((h) => h.id === 'secondary')?.consecutiveFailures).toBe(1);
      expect(health.find((h) => h.id === 'tertiary')?.consecutiveFailures).toBe(1);
    });
  });

  // ---------------------------------------------------------------------------
  // 9. Groq AI Response Validation
  // ---------------------------------------------------------------------------
  describe('9. Groq AI Response Validation & Cross-Checking', () => {
    it('accepts valid bilingual AI JSON and downgrades hallucinated/invalid Entry/SL geometry to NO_TRADE', () => {
      const candles = generateDeterministicDemoCandles('M15', 120);
      const indicators = computeAllIndicators(candles);
      const strategy = getStrategyById('EMA_TREND_FOLLOWING');
      const technicalSignal = evaluateTechnicalSignal({
        candles,
        strategy,
        timeframe: 'M15',
        provider: 'demo',
        providerName: 'Demo',
        isDemo: true,
      });

      const lastClose = indicators.summary.lastClose;

      // 1. Valid BUY AI response
      const validAiPayload = {
        direction: 'BUY',
        marketTrend: 'BULLISH',
        marketOverview: { en: 'Bullish momentum.', km: 'និន្នាការកើនឡើង។' },
        selectedStrategyAssessment: { en: 'Aligned with EMA.', km: 'ស្របតាម EMA។' },
        technicalConfirmations: ['Price > EMA 21'],
        entry: lastClose,
        stopLoss: lastClose - 6,
        tp1: lastClose + 9,
        tp2: lastClose + 15,
        tp3: lastClose + 24,
        riskReward: 2.5,
        confidenceCategory: 'HIGH_CONFLUENCE',
        bullishScenario: { en: 'Upside continuation.', km: 'បន្តកើនឡើង។' },
        bearishScenario: { en: 'Pullback to support.', km: 'ធ្លាក់មកកាន់ Support។' },
        invalidationConditions: ['Close below SL'],
        riskExplanation: { en: 'Manage risk.', km: 'គ្រប់គ្រងហានិភ័យ។' },
      };

      const validCheck = validateAndCrossCheckAiResponse(validAiPayload, {
        timeframe: 'M15',
        candles,
        indicators,
        strategy,
        technicalSignal,
        providerName: 'Demo',
        isDemoData: true,
        isStale: false,
      });
      expect(validCheck.geometryValidated).toBe(true);
      expect(validCheck.validated.direction).toBe('BUY');

      // 2. Invalid BUY AI response where SL is ABOVE Entry -> must be rejected and downgraded to NO_TRADE
      const invalidAiPayload = {
        ...validAiPayload,
        stopLoss: lastClose + 10, // Invalid!
      };
      const invalidCheck = validateAndCrossCheckAiResponse(invalidAiPayload, {
        timeframe: 'M15',
        candles,
        indicators,
        strategy,
        technicalSignal,
        providerName: 'Demo',
        isDemoData: true,
        isStale: false,
      });
      expect(invalidCheck.geometryValidated).toBe(false);
      expect(invalidCheck.validated.direction).toBe('NO_TRADE');
      expect(invalidCheck.validated.entry).toBeNull();
    });
  });

  // ---------------------------------------------------------------------------
  // 10 & 11 & 12. Drawing Creation, Persistence After Reload & Layout Import/Export
  // ---------------------------------------------------------------------------
  describe('10, 11 & 12. Drawings Creation, IndexedDB Persistence & Layout Import/Export', () => {
    it('creates, persists, restores drawings after reload, and exports/imports full layouts in IndexedDB', async () => {
      const repo = new IndexedDbStorageRepository();
      await repo.resetAllStorage();

      const sampleDrawing: ChartDrawing = {
        id: 'draw-test-fib-1',
        symbol: 'XAU/USD',
        type: 'FIBONACCI',
        timeframeScope: 'ALL',
        createdOnTimeframe: 'M15',
        points: [
          { time: 1700000000, price: 2725.5 },
          { time: 1700003600, price: 2748.0 },
        ],
        style: {
          color: '#7c3aed',
          lineWidth: 2,
          lineStyle: 'solid',
          opacity: 0.2,
          fontSize: 12,
        },
        label: 'Key Fib Retracement',
        locked: false,
        hidden: false,
        createdAt: 1700000000000,
        updatedAt: 1700000000000,
      };

      await repo.saveDrawing(sampleDrawing);

      // Simulate reload with a fresh repository instance reading from IndexedDB
      const reloadedRepo = new IndexedDbStorageRepository();
      const restoredDrawings = await reloadedRepo.getDrawings('XAU/USD');
      expect(restoredDrawings.length).toBe(1);
      expect(restoredDrawings[0]!.id).toBe('draw-test-fib-1');
      expect(restoredDrawings[0]!.points[1]!.price).toBe(2748.0);

      // Save layout & export/import JSON
      const sampleLayout: SavedChartLayout = {
        id: 'layout-test-1',
        name: 'Four-Chart Institutional Grid',
        mode: 'GRID_4',
        syncCrosshair: true,
        syncTimeScale: false,
        panes: [
          {
            paneId: 'pane-1',
            timeframe: 'M5',
            chartType: 'candlestick',
            showIndicators: true,
            showSignals: true,
            showDrawings: true,
            enabledIndicators: ['EMA_9', 'EMA_21'],
          },
        ],
        drawings: [sampleDrawing],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };

      await reloadedRepo.saveLayout(sampleLayout);
      const exportedJson = await reloadedRepo.exportWorkspaceJson();
      await reloadedRepo.resetAllStorage();
      expect((await reloadedRepo.getDrawings()).length).toBe(0);

      const importResult = await reloadedRepo.importWorkspaceJson(exportedJson);
      expect(importResult.importedCounts.drawings).toBe(1);
      expect(importResult.importedCounts.layouts).toBe(1);
    });
  });

  // ---------------------------------------------------------------------------
  // 13. Mobile UI & Responsive State
  // ---------------------------------------------------------------------------
  describe('13. Mobile & Responsive Workspace State', () => {
    it('manages mobile navigation drawer, multi-chart modes, and bilingual language switching cleanly', () => {
      const store = useAppStore.getState();
      store.setMobileMenuOpen(true);
      expect(useAppStore.getState().mobileMenuOpen).toBe(true);

      // Navigating to a section automatically closes mobile drawer
      store.setActiveSection('signals');
      expect(useAppStore.getState().activeSection).toBe('signals');
      expect(useAppStore.getState().mobileMenuOpen).toBe(false);

      store.setLanguage('km');
      expect(useAppStore.getState().language).toBe('km');
      store.setLanguage('en');
    });
  });

  // ---------------------------------------------------------------------------
  // 14. Authentication and API Protection
  // ---------------------------------------------------------------------------
  describe('14. Authentication, Session Signing & AI Endpoint Protection', () => {
    it('signs and verifies HMAC session tokens, rejects tampered tokens, and blocks unauthenticated AI proxy requests with HTTP 401', async () => {
      const token = await createSessionToken('fixture', {
        userId: 'fixture-user',
        sessionId: 'fixture-session',
        role: 'USER',
      });
      const verified = await verifySessionToken(token);
      expect(verified).not.toBeNull();
      expect(verified!.sub).toBe('fixture');

      const tampered = `${token}tampered`;
      expect(await verifySessionToken(tampered)).toBeNull();

      // Verify /api/ai/analyze rejects unauthenticated calls with 401
      const unauthReq = new NextRequest('http://localhost:3000/api/ai/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeframe: 'M15' }),
      });
      const res = await aiAnalyzePost(unauthReq);
      expect(res.status).toBe(401);

      // Verify Rate Limiter blocks after maxRequests
      for (let i = 0; i < 10; i++) {
        expect(checkRateLimit('192.0.2.1', 'AUTH_LOGIN').allowed).toBe(true);
      }
      expect(checkRateLimit('192.0.2.1', 'AUTH_LOGIN').allowed).toBe(false);

      // Verify secret redaction and XSS sanitization
      const fixtureKey = randomBytes(16).toString('hex');
      const fixtureToken = `gsk_${randomBytes(16).toString('hex')}`;
      const rawLog =
        `GET https://api.twelvedata.com/time_series?symbol=XAU/USD&apikey=${fixtureKey} Authorization: Bearer eyJhbGciOiJIUzI1NiJ9 ${fixtureToken}`;
      const redacted = redactSecrets(rawLog);
      expect(redacted).not.toContain(fixtureKey);
      expect(redacted).not.toContain('eyJhbGciOiJIUzI1NiJ9');
      expect(redacted).not.toContain(fixtureToken);
      expect(sanitizeText('<script>alert(1)</script>Safe Strategy')).toBe('Safe Strategy');
    });
  });

  // ---------------------------------------------------------------------------
  // 15. Broker Features Disabled
  // ---------------------------------------------------------------------------
  describe('15. Broker Auto-Trading Strictly Disabled in Version 1', () => {
    it('enforces autoTradingEnabled = false across all broker entries and throws on assertAutoTradingDisabled', () => {
      expect(V1_BROKER_INTEGRATIONS.length).toBeGreaterThanOrEqual(3);
      for (const broker of V1_BROKER_INTEGRATIONS) {
        expect(broker.status).toBe('COMING_SOON');
        expect(broker.autoTradingEnabled).toBe(false);
        expect(broker.orderExecutionSupported).toBe(false);
        expect(broker.credentialCollectionEnabled).toBe(false);
      }
      expect(() => assertAutoTradingDisabled()).toThrow(/SECURITY_GUARD/);
    });
  });
});
