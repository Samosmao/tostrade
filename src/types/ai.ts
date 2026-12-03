import { z } from 'zod';
import { ConfidenceCategorySchema, SignalDirectionSchema } from './signal';
import { TimeframeSchema } from './market';

export const BilingualTextSchema = z.object({
  en: z.string(),
  km: z.string(),
});

export type BilingualText = z.infer<typeof BilingualTextSchema>;

export const GroqAIResponseSchema = z.object({
  direction: SignalDirectionSchema,
  marketTrend: z.enum(['STRONG_BULLISH', 'BULLISH', 'NEUTRAL', 'BEARISH', 'STRONG_BEARISH']),
  marketOverview: BilingualTextSchema,
  selectedStrategyAssessment: BilingualTextSchema,
  technicalConfirmations: z.array(z.string()),
  entry: z.number().nullable(),
  stopLoss: z.number().nullable(),
  tp1: z.number().nullable(),
  tp2: z.number().nullable(),
  tp3: z.number().nullable(),
  riskReward: z.number().nullable(),
  confidenceCategory: ConfidenceCategorySchema,
  bullishScenario: BilingualTextSchema,
  bearishScenario: BilingualTextSchema,
  invalidationConditions: z.array(z.string()),
  riskExplanation: BilingualTextSchema,
});

export type GroqAIResponse = z.infer<typeof GroqAIResponseSchema>;

export interface AIAnalysisResult extends GroqAIResponse {
  id: string;
  symbol: string;
  timeframe: z.infer<typeof TimeframeSchema>;
  strategyId: string;
  strategyName: string;
  modelUsed: string;
  providerName: string;
  isDemoData: boolean;
  createdTimestamp: number;
  dataTimestamp: number;
  geometryValidated: boolean;
  validationNotes: string[];
  usedLiveGroqApi: boolean;
}
