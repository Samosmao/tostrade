import { z } from 'zod';
import { ProviderId, Timeframe, TimeframeSchema } from './market';

export const SignalDirectionSchema = z.enum(['BUY', 'SELL', 'NO_TRADE']);
export type SignalDirection = z.infer<typeof SignalDirectionSchema>;

export const ConfidenceCategorySchema = z.enum([
  'HIGH_CONFLUENCE',
  'MODERATE_CONFLUENCE',
  'LOW_CONFLUENCE_WATCH',
  'NO_SETUP',
]);
export type ConfidenceCategory = z.infer<typeof ConfidenceCategorySchema>;

export interface ConditionEvaluationDetail {
  ruleId: string;
  label: string;
  passed: boolean;
  required: boolean;
  actualValue: string;
  expectedValue: string;
  weight: number;
}

export interface PriceLevelsValidation {
  isValid: boolean;
  errors: string[];
  riskDollars: number;
  rrTp1: number;
  rrTp2: number;
  rrTp3: number;
}

export interface TechnicalSignal {
  id: string;
  symbol: string;
  direction: SignalDirection;
  entry: number | null;
  stopLoss: number | null;
  tp1: number | null;
  tp2: number | null;
  tp3: number | null;
  riskRewardTp1: number | null;
  riskRewardTp2: number | null;
  riskRewardTp3: number | null;
  riskDollars: number | null;
  strategyId: string;
  strategyName: string;
  timeframe: Timeframe;
  confirmationTimeframe: Timeframe;
  confirmations: ConditionEvaluationDetail[];
  failedConditions: ConditionEvaluationDetail[];
  invalidationConditions: string[];
  confidenceCategory: ConfidenceCategory;
  confidenceHeuristicScore: number; // 0-100 heuristic quality score (NOT win probability)
  confidenceDisclaimer: string;
  createdTimestamp: number; // UTC ms
  dataTimestamp: number; // Confirmed candle UTC seconds
  expirationTimestamp: number; // UTC ms
  provider: ProviderId;
  providerName: string;
  isDemo: boolean;
  reasonSummary: string;
  source: 'TECHNICAL_ENGINE' | 'AI_ASSISTED';
}

export type SignalOutcomeStatus =
  | 'PENDING'
  | 'TP1_REACHED'
  | 'TP2_REACHED'
  | 'TP3_REACHED'
  | 'STOP_LOSS_HIT'
  | 'EXPIRED'
  | 'AMBIGUOUS_SAME_CANDLE'
  | 'NO_TRADE_LOG';

export const HistoricalSignalRecordSchema = z.object({
  id: z.string(),
  symbol: z.string().regex(/^[A-Z]{3}\/[A-Z]{3}$/),
  timeframe: TimeframeSchema,
  strategyId: z.string(),
  strategyName: z.string(),
  provider: z.enum(['binance', 'exness', 'twelvedata', 'secondary', 'tertiary', 'demo']),
  providerName: z.string(),
  isDemo: z.boolean(),
  direction: SignalDirectionSchema,
  entry: z.number().nullable(),
  stopLoss: z.number().nullable(),
  tp1: z.number().nullable(),
  tp2: z.number().nullable(),
  tp3: z.number().nullable(),
  riskRewardTp2: z.number().nullable(),
  confidenceCategory: ConfidenceCategorySchema,
  createdTimestamp: z.number(),
  dataTimestamp: z.number(),
  expirationTimestamp: z.number(),
  outcomeStatus: z.enum([
    'PENDING',
    'TP1_REACHED',
    'TP2_REACHED',
    'TP3_REACHED',
    'STOP_LOSS_HIT',
    'EXPIRED',
    'AMBIGUOUS_SAME_CANDLE',
    'NO_TRADE_LOG',
  ]),
  outcomeEvaluatedAt: z.number().optional(),
  outcomeNotes: z.string().optional(),
  reasonSummary: z.string(),
  confirmationsCount: z.number(),
  failedCount: z.number(),
  source: z.enum(['TECHNICAL_ENGINE', 'AI_ASSISTED']).default('TECHNICAL_ENGINE'),
});

export type HistoricalSignalRecord = z.infer<typeof HistoricalSignalRecordSchema>;
