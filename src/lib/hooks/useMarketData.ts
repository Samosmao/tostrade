'use client';

import { useAppStore } from '@/lib/store/useAppStore';
import { useMarketStream } from './useMarketStream';
import { useCallback, useEffect } from 'react';
import { applyOffset, offsetFor, useBrokerOffset } from '@/lib/store/useBrokerOffset';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalculatedIndicators } from '@/types/indicators';
import { MarketDatasetResponse, ProviderId, Timeframe } from '@/types/market';
import { TimeframeMatrixRow } from '@/app/api/market/insights/route';

export interface MarketCandlesApiResponse extends MarketDatasetResponse {
  indicators: CalculatedIndicators;
}

export interface MarketInsightsApiResponse {
  symbol: string;
  providerName: string;
  isDemo: boolean;
  updatedAt: number;
  matrix: TimeframeMatrixRow[];
  confluenceSummary: {
    bullishTimeframes: number;
    bearishTimeframes: number;
    neutralTimeframes: number;
    dominantBias: 'BULLISH_CONFLUENCE' | 'BEARISH_CONFLUENCE' | 'MIXED_TRANSITION';
  };
}

export function useMarketCandles(options: {
  timeframe: Timeframe;
  limit?: number;
  preferredProvider?: ProviderId;
  allowDemoFallback?: boolean;
}) {
  const symbol=useAppStore(s=>s.activeSymbol);
  const { timeframe, limit = 250, preferredProvider, allowDemoFallback = true } = options;
  useMarketStream(symbol,timeframe);
  // Read this market's own offset, not "the current one", so a symbol switch can never apply gold's offset to bitcoin.
  const offset = useBrokerOffset((s) => offsetFor(s.all, symbol));
  const hydrated = useBrokerOffset((s) => s.hydrated);
  useEffect(() => { if (!hydrated) useBrokerOffset.getState().hydrate(); }, [hydrated]);
  // Raw feed stays in the cache; the broker offset is applied on read.
  const select = useCallback((d: MarketCandlesApiResponse) => applyOffset(d, d.provider === 'binance' ? offset : 0), [offset]);

  return useQuery<MarketCandlesApiResponse>({
    queryKey: ['market-candles', symbol, timeframe, limit, preferredProvider ?? 'auto', allowDemoFallback],
    queryFn: async () => {
      const params = new URLSearchParams({
        symbol, timeframe,
        limit: String(limit),
        allowDemoFallback: String(allowDemoFallback),
      });
      if (preferredProvider) {
        params.set('preferredProvider', preferredProvider);
      }

      const res = await fetch(`/api/market/candles?${params.toString()}`);
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {
          error?: string;
          message?: string;
        };
        throw new Error(errBody.message || errBody.error || 'DATA UNAVAILABLE');
      }
      return (await res.json()) as MarketCandlesApiResponse;
    },
    select,
    refetchInterval: q => q.state.data?.liveState === 'MARKET_CLOSED' ? 300_000 : 60_000,
    staleTime: 60_000, retry:false, refetchOnWindowFocus:false,
  });
}

export function useMarketInsights(allowDemoFallback = false) {
  const symbol=useAppStore(s=>s.activeSymbol);
  return useQuery<MarketInsightsApiResponse>({
    queryKey: ['market-insights', symbol, allowDemoFallback],
    queryFn: async () => {
      const res = await fetch(`/api/market/insights?symbol=${encodeURIComponent(symbol)}&allowDemoFallback=${allowDemoFallback}`);
      if (!res.ok) {
        throw new Error('DATA UNAVAILABLE');
      }
      return (await res.json()) as MarketInsightsApiResponse;
    },
    refetchInterval: 300_000,
    staleTime: 300_000, retry:false, refetchOnWindowFocus:false,
  });
}

export function useRefreshMarketData() {
  const queryClient = useQueryClient();
  return async (timeframe?: Timeframe) => {
    if (timeframe) {
      await fetch(`/api/market/candles?symbol=${encodeURIComponent(useAppStore.getState().activeSymbol)}&timeframe=${timeframe}&forceRefresh=true`).catch(() => {});
    }
    await queryClient.invalidateQueries({ queryKey: ['market-candles'] });
    await queryClient.invalidateQueries({ queryKey: ['market-insights'] });
  };
}
