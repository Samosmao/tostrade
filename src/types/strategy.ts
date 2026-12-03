import { z } from 'zod';
import { TimeframeSchema } from './market';
import { INDICATOR_IDS } from './indicators';

export const BUILTIN_STRATEGY_IDS = [
  'EMA_TREND_FOLLOWING',
  'RSI_MACD_MOMENTUM',
  'M5_SCALPING',
  'BREAKOUT_RETEST',
  'SR_REVERSAL',
  'SMART_MONEY_CONCEPTS',
  'BOLLINGER_MEAN_REVERSION',
  'MTF_CONFLUENCE',
  'CUSTOM',
] as const;

export type BuiltinStrategyId = (typeof BUILTIN_STRATEGY_IDS)[number];

export const StopLossMethodSchema = z.enum([
  'ATR_MULTIPLIER',
  'SWING_EXTREME',
  'SUPPORT_RESISTANCE',
  'FIXED_DOLLARS',
]);
export type StopLossMethod = z.infer<typeof StopLossMethodSchema>;

export const TakeProfitMethodSchema = z.enum([
  'RISK_REWARD_MULTIPLES',
  'ATR_TARGETS',
  'STRUCTURE_ZONES',
]);
export type TakeProfitMethod = z.infer<typeof TakeProfitMethodSchema>;

export const ConditionMetricSchema = z.enum([
  'CLOSE_VS_EMA9',
  'CLOSE_VS_EMA21',
  'CLOSE_VS_EMA50',
  'CLOSE_VS_EMA200',
  'EMA9_VS_EMA21',
  'EMA21_VS_EMA50',
  'EMA50_VS_EMA200',
  'RSI_VALUE',
  'MACD_HISTOGRAM',
  'MACD_LINE_VS_SIGNAL',
  'STOCH_K',
  'ADX_VALUE',
  'SUPERTREND_DIRECTION',
  'PRICE_VS_BB_UPPER',
  'PRICE_VS_BB_LOWER',
  'DISTANCE_TO_SUPPORT_ATR',
  'DISTANCE_TO_RESISTANCE_ATR',
  'BOS_BULLISH_RECENT',
  'BOS_BEARISH_RECENT',
  'CHOCH_BULLISH_RECENT',
  'CHOCH_BEARISH_RECENT',
  'IN_BULLISH_OB_OR_FVG',
  'IN_BEARISH_OB_OR_FVG',
  'BULLISH_CANDLE_BODY',
  'BEARISH_CANDLE_BODY',
  'HTF_TREND_BULLISH',
  'HTF_TREND_BEARISH',
]);
export type ConditionMetric = z.infer<typeof ConditionMetricSchema>;

export const ConditionOperatorSchema = z.enum([
  'GT',
  'LT',
  'GTE',
  'LTE',
  'EQ',
  'BETWEEN',
]);
export type ConditionOperator = z.infer<typeof ConditionOperatorSchema>;

export const StrategyConditionRuleSchema = z.object({
  id: z.string(),
  label: z.string().min(1).max(120),
  metric: ConditionMetricSchema,
  operator: ConditionOperatorSchema,
  threshold: z.number().finite(),
  secondaryThreshold: z.number().finite().optional(),
  required: z.boolean().default(false),
  weight: z.number().min(1).max(5).default(1),
});

export type StrategyConditionRule = z.infer<typeof StrategyConditionRuleSchema>;

export const StrategyConfigSchema = z.object({
  id: z.string().min(1).max(64),
  presetId: z.enum(BUILTIN_STRATEGY_IDS),
  name: z.string().min(1).max(80),
  description: z.string().min(1).max(500),
  isBuiltIn: z.boolean(),
  activeTimeframe: TimeframeSchema,
  trendConfirmationTimeframe: TimeframeSchema,
  requiredIndicators: z.array(z.enum(INDICATOR_IDS)),
  indicatorParams: z.object({
    rsiPeriod: z.number().int().min(2).max(100).default(14),
    macdFast: z.number().int().min(2).max(100).default(12),
    macdSlow: z.number().int().min(5).max(200).default(26),
    macdSignal: z.number().int().min(2).max(100).default(9),
    atrPeriod: z.number().int().min(2).max(100).default(14),
    adxPeriod: z.number().int().min(2).max(100).default(14),
    bbPeriod: z.number().int().min(5).max(200).default(20),
    bbStdDev: z.number().min(0.5).max(5).default(2),
    supertrendPeriod: z.number().int().min(2).max(100).default(10),
    supertrendMultiplier: z.number().min(0.5).max(10).default(3),
  }),
  buyConditions: z.array(StrategyConditionRuleSchema).min(1),
  sellConditions: z.array(StrategyConditionRuleSchema).min(1),
  minimumConfirmations: z.number().int().min(1).max(12),
  minRiskReward: z.number().min(1.0).max(10.0),
  stopLossMethod: StopLossMethodSchema,
  takeProfitMethod: TakeProfitMethodSchema,
  atrSlMultiplier: z.number().min(0.5).max(8.0),
  fixedSlDollars: z.number().min(1.0).max(200.0).default(12.0),
  tp1Multiplier: z.number().min(0.8).max(10.0).default(1.5),
  tp2Multiplier: z.number().min(1.2).max(15.0).default(2.5),
  tp3Multiplier: z.number().min(1.8).max(20.0).default(4.0),
  validityDurationMinutes: z.number().int().min(5).max(10080).default(240),
  updatedAt: z.number().optional(),
});

export type StrategyConfig = z.infer<typeof StrategyConfigSchema>;
