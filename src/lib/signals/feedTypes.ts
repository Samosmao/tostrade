import type { DeskSymbol } from '@/lib/market/symbols';
import type { Timeframe } from '@/types/market';
import type { TechnicalSignal } from '@/types/signal';
import type { ModelStats } from './modelStats';
import type { LossMemory } from './lossMemory';

export type SignalRowStatus = 'OPEN' | 'TP1' | 'TP2' | 'SL' | 'EXPIRED';

export interface SignalRow {
  id: string;
  symbol: DeskSymbol;
  /** Feed the levels are quoted in. Exness prices are the broker's own and need no offset. */
  feed: 'binance' | 'exness';
  timeframe: Timeframe;
  strategyName: string;
  direction: 'BUY' | 'SELL';
  entry: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number | null;
  quality: number;
  agreeing: number;
  voters: number;
  votes: Array<{ label: string; model?: string; vote: string | null; confidence: number | null; reason: { en: string; km: string } | null }>;
  strategiesFor: number;
  strategiesAgainst: number;
  /** Trending or sideways when the signal was issued. Null on signals from before this was recorded. */
  regime: 'TRENDING' | 'RANGING' | 'MIXED' | null;
  adx: number | null;
  /** Plain warnings recorded with the signal. */
  cautions: string[];
  reason: string;
  source: string;
  status: SignalRowStatus;
  running: boolean;
  createdAt: number;
  closedAt: number | null;
  expiresAt: number;
}

export interface SignalStats { total: number; running: number; wins: number; losses: number; expired: number; tp1: number; tp2: number; winRate: number | null }
export interface TimeframeStats { timeframe: string; wins: number; losses: number; winRate: number | null }

export interface SignalFeed {
  signals: SignalRow[];
  /** All symbols together. */
  stats: SignalStats;
  byTimeframe: TimeframeStats[];
  /** How each AI model's votes turned out on closed signals. */
  byModel?: ModelStats[];
  /** The same numbers per market, so gold's record is never blended with bitcoin's. */
  bySymbol: Array<{ symbol: DeskSymbol; code: string; stats: SignalStats; byTimeframe: TimeframeStats[]; byModel?: ModelStats[]; memory?: LossMemory }>;
  /** Every desk market and whether the super admin has it switched on. Rows and stats above cover the ones that are on. */
  markets: Array<{ symbol: DeskSymbol; code: string; enabled: boolean }>;
  scanner: { lastRunAt: number | null; note: string; timeframes: string[]; strategies: number; symbols: Array<{ symbol: DeskSymbol; code: string; note: string; strategies?: number; adx?: number | null; adxNeeded?: number | null; score?: number | null; scoreNeeded?: number | null }> };
}

/** The chart and signal card were built around TechnicalSignal; a stored row maps onto it directly. */
export function rowToTechnicalSignal(r: SignalRow): TechnicalSignal {
  const risk = Math.abs(r.entry - r.stopLoss) || 1;
  const rr = (tp: number | null) => (tp == null ? null : Math.round((Math.abs(tp - r.entry) / risk) * 100) / 100);
  return {
    id: r.id, symbol: r.symbol, direction: r.direction, entry: r.entry, stopLoss: r.stopLoss, tp1: r.tp1, tp2: r.tp2, tp3: r.tp3,
    riskRewardTp1: rr(r.tp1), riskRewardTp2: rr(r.tp2), riskRewardTp3: rr(r.tp3), riskDollars: risk,
    strategyId: 'signal-desk', strategyName: r.voters ? `${r.strategyName} · AI ${r.agreeing}/${r.voters}` : r.strategyName,
    timeframe: r.timeframe, confirmationTimeframe: r.timeframe, confirmations: [], failedConditions: [], invalidationConditions: [],
    confidenceCategory: r.quality >= 75 ? 'HIGH_CONFLUENCE' : 'MODERATE_CONFLUENCE', confidenceHeuristicScore: r.quality, confidenceDisclaimer: '',
    createdTimestamp: r.createdAt, dataTimestamp: Math.floor(r.createdAt / 1000), expirationTimestamp: r.expiresAt,
    provider: r.feed === 'exness' ? 'exness' : 'binance', providerName: 'Signal desk', isDemo: false, reasonSummary: r.reason, source: 'AI_ASSISTED',
  };
}
