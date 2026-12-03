import {
  CalculatedIndicators,
  IndicatorConfig,
  IndicatorSnapshotSummary,
} from '@/types/indicators';
import { OHLCVCandle } from '@/types/market';
import {
  calculateADX,
  calculateATR,
  calculateBollingerBands,
  calculateConditionalVWAP,
  calculateEMA,
  calculateIchimoku,
  calculateMACD,
  calculatePivotsAndPrevDay,
  calculateRSI,
  calculateSMA,
  calculateStochRSI,
  calculateStochastic,
  calculateSupertrend,
} from './math';
import {
  detectFairValueGaps,
  detectOrderBlocks,
  detectStructureBreaks,
  detectSupportResistanceZones,
  detectSwingPointsAndStructureLabels,
} from './structure';

export const DEFAULT_INDICATOR_CONFIGS: IndicatorConfig[] = [
  // Trend
  {
    id: 'EMA_9',
    name: 'EMA 9 (Fast)',
    category: 'TREND',
    pane: 'MAIN_OVERLAY',
    enabled: true,
    color: '#0284c7',
    lineWidth: 1,
    params: { period: 9 },
  },
  {
    id: 'EMA_21',
    name: 'EMA 21 (Pullback)',
    category: 'TREND',
    pane: 'MAIN_OVERLAY',
    enabled: true,
    color: '#d97706',
    lineWidth: 2,
    params: { period: 21 },
  },
  {
    id: 'EMA_50',
    name: 'EMA 50 (Institutional)',
    category: 'TREND',
    pane: 'MAIN_OVERLAY',
    enabled: true,
    color: '#7c3aed',
    lineWidth: 2,
    params: { period: 50 },
  },
  {
    id: 'EMA_100',
    name: 'EMA 100',
    category: 'TREND',
    pane: 'MAIN_OVERLAY',
    enabled: false,
    color: '#0d9488',
    lineWidth: 1,
    params: { period: 100 },
  },
  {
    id: 'EMA_200',
    name: 'EMA 200 (Macro Trend)',
    category: 'TREND',
    pane: 'MAIN_OVERLAY',
    enabled: true,
    color: '#1e293b',
    lineWidth: 2,
    params: { period: 200 },
  },
  {
    id: 'SMA_20',
    name: 'SMA 20',
    category: 'TREND',
    pane: 'MAIN_OVERLAY',
    enabled: false,
    color: '#64748b',
    lineWidth: 1,
    params: { period: 20 },
  },
  {
    id: 'SUPERTREND',
    name: 'Supertrend (10, 3)',
    category: 'TREND',
    pane: 'MAIN_OVERLAY',
    enabled: false,
    color: '#16a34a',
    secondaryColor: '#dc2626',
    lineWidth: 2,
    params: { period: 10, multiplier: 3 },
  },
  {
    id: 'ICHIMOKU',
    name: 'Ichimoku Cloud (9, 26, 52)',
    category: 'TREND',
    pane: 'MAIN_OVERLAY',
    enabled: false,
    color: '#2563eb',
    secondaryColor: '#ea580c',
    lineWidth: 1,
    params: { conversion: 9, base: 26, spanB: 52 },
  },
  // Momentum
  {
    id: 'RSI',
    name: 'RSI (14)',
    category: 'MOMENTUM',
    pane: 'OSCILLATOR_PANE',
    enabled: true,
    color: '#7c3aed',
    lineWidth: 2,
    params: { period: 14, overbought: 70, oversold: 30 },
  },
  {
    id: 'MACD',
    name: 'MACD (12, 26, 9)',
    category: 'MOMENTUM',
    pane: 'OSCILLATOR_PANE',
    enabled: true,
    color: '#2563eb',
    secondaryColor: '#f59e0b',
    lineWidth: 2,
    params: { fast: 12, slow: 26, signal: 9 },
  },
  {
    id: 'STOCHASTIC',
    name: 'Stochastic (14, 3, 3)',
    category: 'MOMENTUM',
    pane: 'OSCILLATOR_PANE',
    enabled: false,
    color: '#0891b2',
    secondaryColor: '#f97316',
    lineWidth: 1,
    params: { kPeriod: 14, dPeriod: 3, smoothK: 3 },
  },
  {
    id: 'STOCH_RSI',
    name: 'Stochastic RSI (14, 14, 3, 3)',
    category: 'MOMENTUM',
    pane: 'OSCILLATOR_PANE',
    enabled: false,
    color: '#9333ea',
    secondaryColor: '#eab308',
    lineWidth: 1,
    params: { rsiPeriod: 14, stochPeriod: 14, smoothK: 3, smoothD: 3 },
  },
  {
    id: 'ADX',
    name: 'ADX Trend Strength (14)',
    category: 'MOMENTUM',
    pane: 'OSCILLATOR_PANE',
    enabled: false,
    color: '#0f172a',
    lineWidth: 2,
    params: { period: 14 },
  },
  // Volatility
  {
    id: 'ATR',
    name: 'ATR Volatility (14)',
    category: 'VOLATILITY',
    pane: 'OSCILLATOR_PANE',
    enabled: false,
    color: '#d97706',
    lineWidth: 2,
    params: { period: 14 },
  },
  {
    id: 'BOLLINGER_BANDS',
    name: 'Bollinger Bands (20, 2)',
    category: 'VOLATILITY',
    pane: 'MAIN_OVERLAY',
    enabled: false,
    color: '#3b82f6',
    lineWidth: 1,
    params: { period: 20, stdDev: 2 },
  },
  // Market Structure
  {
    id: 'SUPPORT_RESISTANCE',
    name: 'Support & Resistance Zones',
    category: 'STRUCTURE',
    pane: 'MAIN_OVERLAY',
    enabled: true,
    color: '#0f172a',
    lineWidth: 1,
    params: { maxZones: 6 },
  },
  {
    id: 'SWING_POINTS',
    name: 'Swing High / Low Pivots',
    category: 'STRUCTURE',
    pane: 'MAIN_OVERLAY',
    enabled: false,
    color: '#64748b',
    lineWidth: 1,
    params: { lookback: 3 },
  },
  {
    id: 'MARKET_STRUCTURE_LABELS',
    name: 'Structure Labels (HH / HL / LH / LL)',
    category: 'STRUCTURE',
    pane: 'MAIN_OVERLAY',
    enabled: true,
    color: '#334155',
    lineWidth: 1,
    params: { lookback: 3 },
  },
  {
    id: 'BOS_CHOCH',
    name: 'Break of Structure (BOS / CHoCH)',
    category: 'STRUCTURE',
    pane: 'MAIN_OVERLAY',
    enabled: true,
    color: '#0284c7',
    lineWidth: 1,
    params: {},
  },
  {
    id: 'FAIR_VALUE_GAP',
    name: 'Fair Value Gaps (FVG)',
    category: 'STRUCTURE',
    pane: 'MAIN_OVERLAY',
    enabled: false,
    color: '#eab308',
    lineWidth: 1,
    params: {},
  },
  {
    id: 'ORDER_BLOCKS',
    name: 'Institutional Order Blocks (OB)',
    category: 'STRUCTURE',
    pane: 'MAIN_OVERLAY',
    enabled: false,
    color: '#6366f1',
    lineWidth: 1,
    params: {},
  },
  // Additional
  {
    id: 'PIVOT_POINTS',
    name: 'Classic Floor Pivot Points',
    category: 'ADDITIONAL',
    pane: 'MAIN_OVERLAY',
    enabled: false,
    color: '#8b5cf6',
    lineWidth: 1,
    params: {},
  },
  {
    id: 'PREV_DAY_HIGH_LOW',
    name: 'Previous Day High / Low (PDH/PDL)',
    category: 'ADDITIONAL',
    pane: 'MAIN_OVERLAY',
    enabled: false,
    color: '#f59e0b',
    lineWidth: 1,
    params: {},
  },
  {
    id: 'VWAP',
    name: 'Session VWAP (Volume Conditional)',
    category: 'ADDITIONAL',
    pane: 'MAIN_OVERLAY',
    enabled: false,
    color: '#ec4899',
    lineWidth: 2,
    params: {},
  },
];

export interface CustomIndicatorCalculationOptions {
  priceUnit?: number;
  rsiPeriod?: number;
  macdFast?: number;
  macdSlow?: number;
  macdSignal?: number;
  atrPeriod?: number;
  adxPeriod?: number;
  bbPeriod?: number;
  bbStdDev?: number;
  supertrendPeriod?: number;
  supertrendMultiplier?: number;
  smaPeriod?: number;
}

/**
 * Computes the complete indicator suite on a normalized OHLCV series.
 * Note: Always computes all series needed by both the chart and the deterministic strategy engine,
 * ensuring chart visibility toggles never mutate strategy calculations.
 */
export function computeAllIndicators(
  candles: OHLCVCandle[],
  options: CustomIndicatorCalculationOptions = {}
): CalculatedIndicators {
  const ema9 = calculateEMA(candles, 9);
  const ema21 = calculateEMA(candles, 21);
  const ema50 = calculateEMA(candles, 50);
  const ema100 = calculateEMA(candles, 100);
  const ema200 = calculateEMA(candles, 200);
  const sma20 = calculateSMA(candles, options.smaPeriod ?? 20);

  const supertrend = calculateSupertrend(
    candles,
    options.supertrendPeriod ?? 10,
    options.supertrendMultiplier ?? 3
  );
  const ichimoku = calculateIchimoku(candles, 9, 26, 52);

  const rsi = calculateRSI(candles, options.rsiPeriod ?? 14);
  const macd = calculateMACD(
    candles,
    options.macdFast ?? 12,
    options.macdSlow ?? 26,
    options.macdSignal ?? 9
  );
  const stochastic = calculateStochastic(candles, 14, 3, 3);
  const stochRsi = calculateStochRSI(candles, options.rsiPeriod ?? 14, 14, 3, 3);
  const adx = calculateADX(candles, options.adxPeriod ?? 14);

  const atr = calculateATR(candles, options.atrPeriod ?? 14);
  const bollingerBands = calculateBollingerBands(
    candles,
    options.bbPeriod ?? 20,
    options.bbStdDev ?? 2
  );

  const vwapResult = calculateConditionalVWAP(candles);
  const { pivotPoints, prevDayLevels } = calculatePivotsAndPrevDay(candles);

  const lastAtr = atr.length > 0 ? atr[atr.length - 1]!.value : 3.5;
  const swingPoints = detectSwingPointsAndStructureLabels(candles, 3);
  const structureBreaks = detectStructureBreaks(candles, swingPoints);
  const fairValueGaps = detectFairValueGaps(candles);
  const orderBlocks = detectOrderBlocks(candles, options.priceUnit ?? .01);
  const supportResistance = detectSupportResistanceZones(candles, swingPoints, lastAtr, options.priceUnit ?? .01);

  const lastClose = candles.length > 0 ? candles[candles.length - 1]!.close : 0;
  const lastEma9 = ema9.length > 0 ? ema9[ema9.length - 1]!.value : null;
  const lastEma21 = ema21.length > 0 ? ema21[ema21.length - 1]!.value : null;
  const lastEma50 = ema50.length > 0 ? ema50[ema50.length - 1]!.value : null;
  const lastEma100 = ema100.length > 0 ? ema100[ema100.length - 1]!.value : null;
  const lastEma200 = ema200.length > 0 ? ema200[ema200.length - 1]!.value : null;
  const lastSma20 = sma20.length > 0 ? sma20[sma20.length - 1]!.value : null;
  const lastRsi = rsi.length > 0 ? rsi[rsi.length - 1]!.value : null;
  const lastMacd = macd.length > 0 ? macd[macd.length - 1]! : null;
  const lastStoch = stochastic.length > 0 ? stochastic[stochastic.length - 1]! : null;
  const lastStochRsi = stochRsi.length > 0 ? stochRsi[stochRsi.length - 1]! : null;
  const lastAdx = adx.length > 0 ? adx[adx.length - 1]! : null;
  const lastBb = bollingerBands.length > 0 ? bollingerBands[bollingerBands.length - 1]! : null;
  const lastSupertrend = supertrend.length > 0 ? supertrend[supertrend.length - 1]! : null;
  const lastIchimoku = ichimoku.length > 0 ? ichimoku[ichimoku.length - 1]! : null;
  const lastVwap =
    vwapResult.available && vwapResult.points.length > 0
      ? vwapResult.points[vwapResult.points.length - 1]!.value
      : null;

  // Determine EMA Alignment
  let emaAlignment: IndicatorSnapshotSummary['emaAlignment'] = 'MIXED';
  if (lastEma9 !== null && lastEma21 !== null && lastEma50 !== null) {
    if (lastEma9 > lastEma21 && lastEma21 > lastEma50) {
      emaAlignment = 'BULLISH_STACK';
    } else if (lastEma9 < lastEma21 && lastEma21 < lastEma50) {
      emaAlignment = 'BEARISH_STACK';
    }
  }

  // Determine Overall Trend Bias
  let trendScore = 0;
  if (lastEma21 !== null && lastClose > lastEma21) trendScore += 1;
  else if (lastEma21 !== null) trendScore -= 1;

  if (lastEma50 !== null && lastClose > lastEma50) trendScore += 1;
  else if (lastEma50 !== null) trendScore -= 1;

  if (lastEma200 !== null && lastClose > lastEma200) trendScore += 1;
  else if (lastEma200 !== null) trendScore -= 1;

  if (emaAlignment === 'BULLISH_STACK') trendScore += 1;
  if (emaAlignment === 'BEARISH_STACK') trendScore -= 1;

  let trendBias: IndicatorSnapshotSummary['trendBias'] = 'NEUTRAL';
  if (trendScore >= 3) trendBias = 'STRONG_BULLISH';
  else if (trendScore >= 1) trendBias = 'BULLISH';
  else if (trendScore <= -3) trendBias = 'STRONG_BEARISH';
  else if (trendScore <= -1) trendBias = 'BEARISH';

  // Determine Volatility Regime from ATR relative to price (%)
  const atrPct = lastClose > 0 ? (lastAtr / lastClose) * 100 : 0.1;
  let volatilityRegime: IndicatorSnapshotSummary['volatilityRegime'] = 'NORMAL';
  if (atrPct < 0.06) volatilityRegime = 'LOW';
  else if (atrPct > 0.45) volatilityRegime = 'EXTREME';
  else if (atrPct > 0.22) volatilityRegime = 'HIGH';

  // Market Structure Trend from recent swings
  const recentSwings = swingPoints.slice(-6);
  const hhHlCount = recentSwings.filter(
    (s) => s.structureLabel === 'HH' || s.structureLabel === 'HL'
  ).length;
  const lhLlCount = recentSwings.filter(
    (s) => s.structureLabel === 'LH' || s.structureLabel === 'LL'
  ).length;

  let marketStructureTrend: IndicatorSnapshotSummary['marketStructureTrend'] =
    'RANGING_TRANSITION';
  if (hhHlCount >= 3 && hhHlCount > lhLlCount) {
    marketStructureTrend = 'UPTREND_HH_HL';
  } else if (lhLlCount >= 3 && lhLlCount > hhHlCount) {
    marketStructureTrend = 'DOWNTREND_LH_LL';
  }

  const supportsBelow = supportResistance
    .filter((z) => z.level <= lastClose)
    .sort((a, b) => b.level - a.level);
  const resistancesAbove = supportResistance
    .filter((z) => z.level > lastClose)
    .sort((a, b) => a.level - b.level);

  const summary: IndicatorSnapshotSummary = {
    lastClose,
    ema9: lastEma9,
    ema21: lastEma21,
    ema50: lastEma50,
    ema100: lastEma100,
    ema200: lastEma200,
    sma20: lastSma20,
    rsi14: lastRsi,
    macd: lastMacd
      ? { macd: lastMacd.macd, signal: lastMacd.signal, histogram: lastMacd.histogram }
      : null,
    stochastic: lastStoch ? { k: lastStoch.k, d: lastStoch.d } : null,
    stochRsi: lastStochRsi ? { k: lastStochRsi.k, d: lastStochRsi.d } : null,
    adx14: lastAdx
      ? { adx: lastAdx.adx, plusDI: lastAdx.plusDI, minusDI: lastAdx.minusDI }
      : null,
    atr14: atr.length > 0 ? lastAtr : null,
    bollinger: lastBb
      ? {
          upper: lastBb.upper,
          middle: lastBb.middle,
          lower: lastBb.lower,
          bandwidth: lastBb.bandwidth,
          percentB: lastBb.percentB,
        }
      : null,
    supertrend: lastSupertrend
      ? { value: lastSupertrend.value, direction: lastSupertrend.direction }
      : null,
    ichimoku:
      lastIchimoku &&
      lastIchimoku.tenkanSen !== null &&
      lastIchimoku.kijunSen !== null &&
      lastIchimoku.senkouSpanA !== null &&
      lastIchimoku.senkouSpanB !== null
        ? {
            tenkan: lastIchimoku.tenkanSen,
            kijun: lastIchimoku.kijunSen,
            spanA: lastIchimoku.senkouSpanA,
            spanB: lastIchimoku.senkouSpanB,
            bias:
              lastClose > Math.max(lastIchimoku.senkouSpanA, lastIchimoku.senkouSpanB)
                ? 'BULLISH'
                : lastClose < Math.min(lastIchimoku.senkouSpanA, lastIchimoku.senkouSpanB)
                  ? 'BEARISH'
                  : 'NEUTRAL',
          }
        : null,
    vwap: lastVwap,
    vwapAvailable: vwapResult.available,
    pivotPoints,
    prevDay: prevDayLevels,
    trendBias,
    emaAlignment,
    volatilityRegime,
    marketStructureTrend,
    nearestSupport: supportsBelow[0]?.level ?? null,
    nearestResistance: resistancesAbove[0]?.level ?? null,
  };

  return {
    ema9,
    ema21,
    ema50,
    ema100,
    ema200,
    sma20,
    supertrend,
    ichimoku,
    rsi,
    macd,
    stochastic,
    stochRsi,
    adx,
    atr,
    bollingerBands,
    vwap: vwapResult.points,
    vwapAvailable: vwapResult.available,
    swingPoints,
    structureBreaks,
    fairValueGaps,
    orderBlocks,
    supportResistance,
    pivotPoints,
    prevDayLevels,
    summary,
  };
}
