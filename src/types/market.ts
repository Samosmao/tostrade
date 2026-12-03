import { z } from 'zod';

export const TIMEFRAMES = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1'] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

export const TimeframeSchema = z.enum(TIMEFRAMES);

export const TIMEFRAME_METADATA: Record<
  Timeframe,
  {
    label: string;
    twelveDataInterval: string;
    seconds: number;
    staleThresholdSeconds: number;
    defaultBars: number;
  }
> = {
  M1: {
    label: '1 Minute',
    twelveDataInterval: '1min',
    seconds: 60,
    staleThresholdSeconds: 180,
    defaultBars: 250,
  },
  M5: {
    label: '5 Minutes',
    twelveDataInterval: '5min',
    seconds: 300,
    staleThresholdSeconds: 600,
    defaultBars: 250,
  },
  M15: {
    label: '15 Minutes',
    twelveDataInterval: '15min',
    seconds: 900,
    staleThresholdSeconds: 1800,
    defaultBars: 250,
  },
  M30: {
    label: '30 Minutes',
    twelveDataInterval: '30min',
    seconds: 1800,
    staleThresholdSeconds: 3600,
    defaultBars: 250,
  },
  H1: {
    label: '1 Hour',
    twelveDataInterval: '1h',
    seconds: 3600,
    staleThresholdSeconds: 7200,
    defaultBars: 250,
  },
  H4: {
    label: '4 Hours',
    twelveDataInterval: '4h',
    seconds: 14400,
    staleThresholdSeconds: 28800,
    defaultBars: 250,
  },
  D1: {
    label: '1 Day',
    twelveDataInterval: '1day',
    seconds: 86400,
    staleThresholdSeconds: 172800,
    defaultBars: 250,
  },
  W1: {
    label: '1 Week',
    twelveDataInterval: '1week',
    seconds: 604800,
    staleThresholdSeconds: 1209600,
    defaultBars: 200,
  },
};

export const OHLCVCandleSchema = z
  .object({
    /** UTC Unix timestamp in seconds (candle open time) */
    time: z.number().int().positive(),
    open: z.number().positive().finite(),
    high: z.number().positive().finite(),
    low: z.number().positive().finite(),
    close: z.number().positive().finite(),
    /** Optional tick/real volume; 0 or undefined when spot forex provider omits volume */
    volume: z.number().nonnegative().finite().optional(),
    /** True when the candle period has fully closed according to UTC clock */
    isConfirmed: z.boolean().default(true),
  })
  .refine((c) => c.high >= Math.max(c.open, c.close, c.low), {
    message: 'Candle high must be >= open, close, and low',
  })
  .refine((c) => c.low <= Math.min(c.open, c.close, c.high), {
    message: 'Candle low must be <= open, close, and high',
  });

export type OHLCVCandle = z.infer<typeof OHLCVCandleSchema>;

export type ProviderId = 'binance' | 'exness' | 'twelvedata' | 'secondary' | 'tertiary' | 'demo';

export interface MarketQuote {
  symbol: string;
  price: number;
  bid?: number;
  ask?: number;
  open: number;
  high: number;
  low: number;
  previousClose: number;
  change: number;
  changePercent: number;
  timestamp: number; // UTC seconds
  provider: ProviderId;
  providerName: string;
  isDemo: boolean;
  isDelayed: boolean;
  freshnessStatus: 'FRESH' | 'DELAYED' | 'STALE' | 'MARKET_CLOSED';
}

export interface MarketStatus {
  isOpen: boolean;
  sessionName: string;
  nextEventLabel: string;
  serverTimeUtc: string;
  reason?: string;
}

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface ProviderHealthStatus {
  id: ProviderId;
  name: string;
  priority: number;
  configured: boolean;
  available: boolean;
  circuitState: CircuitState;
  consecutiveFailures: number;
  lastSuccessAt: number | null;
  lastFailureAt: number | null;
  lastError: string | null;
  cooldownUntil: number | null;
  rateLimitRemaining: number | null;
  latencyMs: number | null;
  isDemo: boolean;
}

export interface MarketDatasetResponse {
  deliveryStatus?: string;
  liveState?: import('@/lib/market/liveState').LiveState;
  digits?: number;
  quoteType?: string;
  symbol: string;
  timeframe: Timeframe;
  candles: OHLCVCandle[];
  quote: MarketQuote;
  marketStatus: MarketStatus;
  provider: ProviderId;
  providerName: string;
  isDemo: boolean;
  isStale: boolean;
  fetchedAt: number; // UTC ms
  providerHealth: ProviderHealthStatus[];
}
