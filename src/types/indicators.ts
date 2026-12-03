import { z } from 'zod';

export const INDICATOR_IDS = [
  // Trend
  'EMA_9',
  'EMA_21',
  'EMA_50',
  'EMA_100',
  'EMA_200',
  'SMA_20',
  'SUPERTREND',
  'ICHIMOKU',
  // Momentum
  'RSI',
  'MACD',
  'STOCHASTIC',
  'STOCH_RSI',
  'ADX',
  // Volatility
  'ATR',
  'BOLLINGER_BANDS',
  // Market Structure
  'SUPPORT_RESISTANCE',
  'SWING_POINTS',
  'MARKET_STRUCTURE_LABELS', // HH, HL, LH, LL
  'BOS_CHOCH',
  'FAIR_VALUE_GAP',
  'ORDER_BLOCKS',
  // Additional
  'PIVOT_POINTS',
  'PREV_DAY_HIGH_LOW',
  'VWAP',
] as const;

export type IndicatorId = (typeof INDICATOR_IDS)[number];

export type IndicatorCategory = 'TREND' | 'MOMENTUM' | 'VOLATILITY' | 'STRUCTURE' | 'ADDITIONAL';

export type IndicatorPane = 'MAIN_OVERLAY' | 'OSCILLATOR_PANE';

export interface IndicatorConfig {
  id: IndicatorId;
  name: string;
  category: IndicatorCategory;
  pane: IndicatorPane;
  enabled: boolean; // Chart visibility toggle (separate from strategy calculation!)
  color: string;
  secondaryColor?: string;
  lineWidth: 1 | 2 | 3 | 4;
  lineStyle?: 'solid' | 'dashed' | 'dotted';
  params: Record<string, number>;
}

export interface TimeValuePoint {
  time: number;
  value: number;
}

export interface SupertrendPoint {
  time: number;
  value: number;
  direction: 1 | -1; // 1 = bullish, -1 = bearish
  upperBand: number;
  lowerBand: number;
}

export interface IchimokuPoint {
  time: number;
  tenkanSen: number | null;
  kijunSen: number | null;
  senkouSpanA: number | null;
  senkouSpanB: number | null;
  chikouSpan: number | null;
}

export interface MACDPoint {
  time: number;
  macd: number;
  signal: number;
  histogram: number;
}

export interface StochasticPoint {
  time: number;
  k: number;
  d: number;
}

export interface ADXPoint {
  time: number;
  adx: number;
  plusDI: number;
  minusDI: number;
}

export interface BollingerBandPoint {
  time: number;
  upper: number;
  middle: number;
  lower: number;
  bandwidth: number;
  percentB: number;
}

export interface SwingPoint {
  time: number;
  price: number;
  index: number;
  type: 'SWING_HIGH' | 'SWING_LOW';
  structureLabel?: 'HH' | 'HL' | 'LH' | 'LL';
}

export interface StructureBreakEvent {
  time: number;
  fromTime: number;
  level: number;
  type: 'BOS' | 'CHOCH';
  direction: 'BULLISH' | 'BEARISH';
  description: string;
}

export interface FairValueGapZone {
  id: string;
  startTime: number;
  endTime: number;
  top: number;
  bottom: number;
  midpoint: number;
  direction: 'BULLISH' | 'BEARISH';
  mitigated: boolean;
}

export interface OrderBlockZone {
  id: string;
  startTime: number;
  endTime: number;
  top: number;
  bottom: number;
  direction: 'BULLISH' | 'BEARISH';
  mitigated: boolean;
  strength: number;
}

export interface SupportResistanceZone {
  id: string;
  level: number;
  upperBound: number;
  lowerBound: number;
  touches: number;
  role: 'SUPPORT' | 'RESISTANCE' | 'FLIP_ZONE';
  strength: 'STRONG' | 'MODERATE' | 'MINOR';
  lastTestedTime: number;
}

export interface PivotLevels {
  pivot: number;
  r1: number;
  r2: number;
  r3: number;
  s1: number;
  s2: number;
  s3: number;
}

export interface PreviousDayLevels {
  high: number;
  low: number;
  close: number;
}

export interface IndicatorSnapshotSummary {
  lastClose: number;
  ema9: number | null;
  ema21: number | null;
  ema50: number | null;
  ema100: number | null;
  ema200: number | null;
  sma20: number | null;
  rsi14: number | null;
  macd: { macd: number; signal: number; histogram: number } | null;
  stochastic: { k: number; d: number } | null;
  stochRsi: { k: number; d: number } | null;
  adx14: { adx: number; plusDI: number; minusDI: number } | null;
  atr14: number | null;
  bollinger: { upper: number; middle: number; lower: number; bandwidth: number; percentB: number } | null;
  supertrend: { value: number; direction: 1 | -1 } | null;
  ichimoku: { tenkan: number; kijun: number; spanA: number; spanB: number; bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' } | null;
  vwap: number | null;
  vwapAvailable: boolean;
  pivotPoints: PivotLevels | null;
  prevDay: PreviousDayLevels | null;
  trendBias: 'STRONG_BULLISH' | 'BULLISH' | 'NEUTRAL' | 'BEARISH' | 'STRONG_BEARISH';
  emaAlignment: 'BULLISH_STACK' | 'BEARISH_STACK' | 'MIXED';
  volatilityRegime: 'LOW' | 'NORMAL' | 'HIGH' | 'EXTREME';
  marketStructureTrend: 'UPTREND_HH_HL' | 'DOWNTREND_LH_LL' | 'RANGING_TRANSITION';
  nearestSupport: number | null;
  nearestResistance: number | null;
}

export interface CalculatedIndicators {
  ema9: TimeValuePoint[];
  ema21: TimeValuePoint[];
  ema50: TimeValuePoint[];
  ema100: TimeValuePoint[];
  ema200: TimeValuePoint[];
  sma20: TimeValuePoint[];
  supertrend: SupertrendPoint[];
  ichimoku: IchimokuPoint[];
  rsi: TimeValuePoint[];
  macd: MACDPoint[];
  stochastic: StochasticPoint[];
  stochRsi: StochasticPoint[];
  adx: ADXPoint[];
  atr: TimeValuePoint[];
  bollingerBands: BollingerBandPoint[];
  vwap: TimeValuePoint[];
  vwapAvailable: boolean;
  swingPoints: SwingPoint[];
  structureBreaks: StructureBreakEvent[];
  fairValueGaps: FairValueGapZone[];
  orderBlocks: OrderBlockZone[];
  supportResistance: SupportResistanceZone[];
  pivotPoints: PivotLevels | null;
  prevDayLevels: PreviousDayLevels | null;
  summary: IndicatorSnapshotSummary;
}

export const IndicatorPresetSchema = z.object({
  id: z.string(),
  name: z.string().min(1).max(80),
  createdAt: z.number(),
  configs: z.array(
    z.object({
      id: z.enum(INDICATOR_IDS),
      name: z.string(),
      category: z.enum(['TREND', 'MOMENTUM', 'VOLATILITY', 'STRUCTURE', 'ADDITIONAL']),
      pane: z.enum(['MAIN_OVERLAY', 'OSCILLATOR_PANE']),
      enabled: z.boolean(),
      color: z.string(),
      secondaryColor: z.string().optional(),
      lineWidth: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
      lineStyle: z.enum(['solid', 'dashed', 'dotted']).optional(),
      params: z.record(z.string(), z.number()),
    })
  ),
});

export type IndicatorPreset = z.infer<typeof IndicatorPresetSchema>;
