import { computeConfluence } from '@/lib/indicators/confluence';
import { TIMEFRAME_METADATA } from '@/types/market';
import { CalculatedIndicators } from '@/types/indicators';
import { OHLCVCandle, ProviderId, Timeframe } from '@/types/market';
import {
  ConditionEvaluationDetail,
  ConfidenceCategory,
  HistoricalSignalRecord,
  SignalDirection,
  SignalOutcomeStatus,
  TechnicalSignal,
} from '@/types/signal';
import { ConditionMetric, StrategyConditionRule, StrategyConfig } from '@/types/strategy';
import { computeAllIndicators } from '../indicators/engine';
import { getConfirmedCandlesForAnalysis } from '../market/calendar';
import { validateSignalPriceGeometry } from './validator';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

const HEURISTIC_DISCLAIMER =
  'Heuristic Rule-Confluence Rating — Measures alignment with deterministic technical conditions, not a statistically guaranteed win probability.';

/**
 * Resolves a numeric metric value from the computed indicators and confirmed candle series.
 */
function resolveMetricValue(
  metric: ConditionMetric,
  candles: OHLCVCandle[],
  indicators: CalculatedIndicators,
  htfIndicators?: CalculatedIndicators
): { value: number | null; formatted: string } {
  const s = indicators.summary;
  const lastCandle = candles[candles.length - 1];
  if (!lastCandle) return { value: null, formatted: 'N/A' };

  const atr = s.atr14 ?? 3.5;

  switch (metric) {
    case 'CLOSE_VS_EMA9': {
      if (s.ema9 === null) return { value: null, formatted: 'N/A' };
      const diff = round2(s.lastClose - s.ema9);
      return { value: diff, formatted: `Close ${s.lastClose.toFixed(2)} vs EMA9 ${s.ema9.toFixed(2)} (${diff >= 0 ? '+' : ''}${diff})` };
    }
    case 'CLOSE_VS_EMA21': {
      if (s.ema21 === null) return { value: null, formatted: 'N/A' };
      const diff = round2(s.lastClose - s.ema21);
      return { value: diff, formatted: `Close ${s.lastClose.toFixed(2)} vs EMA21 ${s.ema21.toFixed(2)} (${diff >= 0 ? '+' : ''}${diff})` };
    }
    case 'CLOSE_VS_EMA50': {
      if (s.ema50 === null) return { value: null, formatted: 'N/A' };
      const diff = round2(s.lastClose - s.ema50);
      return { value: diff, formatted: `Close ${s.lastClose.toFixed(2)} vs EMA50 ${s.ema50.toFixed(2)} (${diff >= 0 ? '+' : ''}${diff})` };
    }
    case 'CLOSE_VS_EMA200': {
      if (s.ema200 === null) return { value: null, formatted: 'N/A' };
      const diff = round2(s.lastClose - s.ema200);
      return { value: diff, formatted: `Close ${s.lastClose.toFixed(2)} vs EMA200 ${s.ema200.toFixed(2)} (${diff >= 0 ? '+' : ''}${diff})` };
    }
    case 'EMA9_VS_EMA21': {
      if (s.ema9 === null || s.ema21 === null) return { value: null, formatted: 'N/A' };
      const diff = round2(s.ema9 - s.ema21);
      return { value: diff, formatted: `EMA9 ${s.ema9.toFixed(2)} vs EMA21 ${s.ema21.toFixed(2)} (${diff >= 0 ? '+' : ''}${diff})` };
    }
    case 'EMA21_VS_EMA50': {
      if (s.ema21 === null || s.ema50 === null) return { value: null, formatted: 'N/A' };
      const diff = round2(s.ema21 - s.ema50);
      return { value: diff, formatted: `EMA21 ${s.ema21.toFixed(2)} vs EMA50 ${s.ema50.toFixed(2)} (${diff >= 0 ? '+' : ''}${diff})` };
    }
    case 'EMA50_VS_EMA200': {
      if (s.ema50 === null || s.ema200 === null) return { value: null, formatted: 'N/A' };
      const diff = round2(s.ema50 - s.ema200);
      return { value: diff, formatted: `EMA50 ${s.ema50.toFixed(2)} vs EMA200 ${s.ema200.toFixed(2)} (${diff >= 0 ? '+' : ''}${diff})` };
    }
    case 'RSI_VALUE': {
      if (s.rsi14 === null) return { value: null, formatted: 'N/A' };
      return { value: s.rsi14, formatted: `RSI(14) = ${s.rsi14.toFixed(2)}` };
    }
    case 'MACD_HISTOGRAM': {
      if (!s.macd) return { value: null, formatted: 'N/A' };
      return { value: s.macd.histogram, formatted: `MACD Hist = ${s.macd.histogram.toFixed(2)}` };
    }
    case 'MACD_LINE_VS_SIGNAL': {
      if (!s.macd) return { value: null, formatted: 'N/A' };
      const diff = round2(s.macd.macd - s.macd.signal);
      return { value: diff, formatted: `MACD(${s.macd.macd.toFixed(2)}) - Sig(${s.macd.signal.toFixed(2)}) = ${diff}` };
    }
    case 'STOCH_K': {
      if (!s.stochastic) return { value: null, formatted: 'N/A' };
      return { value: s.stochastic.k, formatted: `Stoch %K = ${s.stochastic.k.toFixed(2)}` };
    }
    case 'ADX_VALUE': {
      if (!s.adx14) return { value: null, formatted: 'N/A' };
      return { value: s.adx14.adx, formatted: `ADX(14) = ${s.adx14.adx.toFixed(2)}` };
    }
    case 'SUPERTREND_DIRECTION': {
      if (!s.supertrend) return { value: null, formatted: 'N/A' };
      return {
        value: s.supertrend.direction,
        formatted: s.supertrend.direction === 1 ? 'Bullish (+1)' : 'Bearish (-1)',
      };
    }
    case 'PRICE_VS_BB_UPPER':
    case 'PRICE_VS_BB_LOWER': {
      if (!s.bollinger) return { value: null, formatted: 'N/A' };
      return {
        value: s.bollinger.percentB,
        formatted: `Bollinger %B = ${s.bollinger.percentB.toFixed(2)}`,
      };
    }
    case 'DISTANCE_TO_SUPPORT_ATR': {
      if (s.nearestSupport === null) return { value: 99, formatted: 'No nearby support' };
      const distAtr = round2(Math.abs(s.lastClose - s.nearestSupport) / Math.max(0.5, atr));
      return {
        value: distAtr,
        formatted: `${distAtr} ATR from Support ($${s.nearestSupport.toFixed(2)})`,
      };
    }
    case 'DISTANCE_TO_RESISTANCE_ATR': {
      if (s.nearestResistance === null) return { value: 99, formatted: 'No nearby resistance' };
      const distAtr = round2(Math.abs(s.nearestResistance - s.lastClose) / Math.max(0.5, atr));
      return {
        value: distAtr,
        formatted: `${distAtr} ATR from Resistance ($${s.nearestResistance.toFixed(2)})`,
      };
    }
    case 'BOS_BULLISH_RECENT': {
      const recentBreaks = indicators.structureBreaks.slice(-3);
      const hasBull = recentBreaks.some((b) => b.direction === 'BULLISH');
      return { value: hasBull ? 1 : 0, formatted: hasBull ? 'Bullish BOS/CHoCH Active' : 'None' };
    }
    case 'BOS_BEARISH_RECENT': {
      const recentBreaks = indicators.structureBreaks.slice(-3);
      const hasBear = recentBreaks.some((b) => b.direction === 'BEARISH');
      return { value: hasBear ? 1 : 0, formatted: hasBear ? 'Bearish BOS/CHoCH Active' : 'None' };
    }
    case 'CHOCH_BULLISH_RECENT': {
      const hasBullChoch = indicators.structureBreaks
        .slice(-3)
        .some((b) => b.type === 'CHOCH' && b.direction === 'BULLISH');
      return { value: hasBullChoch ? 1 : 0, formatted: hasBullChoch ? 'Bullish CHoCH Active' : 'None' };
    }
    case 'CHOCH_BEARISH_RECENT': {
      const hasBearChoch = indicators.structureBreaks
        .slice(-3)
        .some((b) => b.type === 'CHOCH' && b.direction === 'BEARISH');
      return { value: hasBearChoch ? 1 : 0, formatted: hasBearChoch ? 'Bearish CHoCH Active' : 'None' };
    }
    case 'IN_BULLISH_OB_OR_FVG': {
      const unmitigatedBullOb = indicators.orderBlocks.some(
        (ob) =>
          ob.direction === 'BULLISH' &&
          !ob.mitigated &&
          s.lastClose >= ob.bottom - atr &&
          s.lastClose <= ob.top + atr * 2
      );
      const unmitigatedBullFvg = indicators.fairValueGaps.some(
        (fvg) =>
          fvg.direction === 'BULLISH' &&
          !fvg.mitigated &&
          s.lastClose >= fvg.bottom - atr &&
          s.lastClose <= fvg.top + atr * 2
      );
      const active = unmitigatedBullOb || unmitigatedBullFvg ? 1 : 0;
      return {
        value: active,
        formatted: active ? 'Bullish OB/FVG Zone Active' : 'No unmitigated zone in range',
      };
    }
    case 'IN_BEARISH_OB_OR_FVG': {
      const unmitigatedBearOb = indicators.orderBlocks.some(
        (ob) =>
          ob.direction === 'BEARISH' &&
          !ob.mitigated &&
          s.lastClose <= ob.top + atr &&
          s.lastClose >= ob.bottom - atr * 2
      );
      const unmitigatedBearFvg = indicators.fairValueGaps.some(
        (fvg) =>
          fvg.direction === 'BEARISH' &&
          !fvg.mitigated &&
          s.lastClose <= fvg.top + atr &&
          s.lastClose >= fvg.bottom - atr * 2
      );
      const active = unmitigatedBearOb || unmitigatedBearFvg ? 1 : 0;
      return {
        value: active,
        formatted: active ? 'Bearish OB/FVG Zone Active' : 'No unmitigated zone in range',
      };
    }
    case 'BULLISH_CANDLE_BODY': {
      const body = round2(lastCandle.close - lastCandle.open);
      return { value: body, formatted: `Candle Body = ${body >= 0 ? '+' : ''}${body.toFixed(2)}` };
    }
    case 'BEARISH_CANDLE_BODY': {
      const body = round2(lastCandle.open - lastCandle.close);
      return { value: body, formatted: `Bearish Body = ${body >= 0 ? '+' : ''}${body.toFixed(2)}` };
    }
    case 'HTF_TREND_BULLISH': {
      const targetSummary = htfIndicators ? htfIndicators.summary : s;
      const isBull =
        targetSummary.trendBias === 'STRONG_BULLISH' || targetSummary.trendBias === 'BULLISH';
      return {
        value: isBull ? 1 : 0,
        formatted: `HTF Trend = ${targetSummary.trendBias}`,
      };
    }
    case 'HTF_TREND_BEARISH': {
      const targetSummary = htfIndicators ? htfIndicators.summary : s;
      const isBear =
        targetSummary.trendBias === 'STRONG_BEARISH' || targetSummary.trendBias === 'BEARISH';
      return {
        value: isBear ? 1 : 0,
        formatted: `HTF Trend = ${targetSummary.trendBias}`,
      };
    }
  }
}

function evaluateSingleRule(
  rule: StrategyConditionRule,
  candles: OHLCVCandle[],
  indicators: CalculatedIndicators,
  htfIndicators?: CalculatedIndicators
): ConditionEvaluationDetail {
  const resolved = resolveMetricValue(rule.metric, candles, indicators, htfIndicators);
  if (resolved.value === null) {
    return {
      ruleId: rule.id,
      label: rule.label,
      passed: false,
      required: rule.required,
      actualValue: 'Insufficient data',
      expectedValue: `${rule.operator} ${rule.threshold}`,
      weight: rule.weight,
    };
  }

  let passed = false;
  let expectedValue = `${rule.operator} ${rule.threshold}`;

  switch (rule.operator) {
    case 'GT':
      passed = resolved.value > rule.threshold;
      expectedValue = `> ${rule.threshold}`;
      break;
    case 'GTE':
      passed = resolved.value >= rule.threshold;
      expectedValue = `>= ${rule.threshold}`;
      break;
    case 'LT':
      passed = resolved.value < rule.threshold;
      expectedValue = `< ${rule.threshold}`;
      break;
    case 'LTE':
      passed = resolved.value <= rule.threshold;
      expectedValue = `<= ${rule.threshold}`;
      break;
    case 'EQ':
      passed = Math.abs(resolved.value - rule.threshold) < 1e-6;
      expectedValue = `== ${rule.threshold}`;
      break;
    case 'BETWEEN': {
      const upper = rule.secondaryThreshold ?? rule.threshold + 20;
      passed = resolved.value >= rule.threshold && resolved.value <= upper;
      expectedValue = `${rule.threshold} to ${upper}`;
      break;
    }
  }

  return {
    ruleId: rule.id,
    label: rule.label,
    passed,
    required: rule.required,
    actualValue: resolved.formatted,
    expectedValue,
    weight: rule.weight,
  };
}

/**
 * Computes deterministic Entry, Stop Loss, TP1, TP2, TP3 levels for BUY or SELL.
 */
function calculateSignalPriceLevels(
  direction: 'BUY' | 'SELL',
  entry: number,
  strategy: StrategyConfig,
  indicators: CalculatedIndicators
): {
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  invalidationConditions: string[];
} {
  const atr = Math.max(1.2, indicators.summary.atr14 ?? 4.0);
  let slDistance = round2(atr * strategy.atrSlMultiplier);

  if (strategy.stopLossMethod === 'FIXED_DOLLARS') {
    slDistance = Math.max(1.5, strategy.fixedSlDollars);
  } else if (strategy.stopLossMethod === 'SWING_EXTREME') {
    if (direction === 'BUY') {
      const recentLow = indicators.swingPoints
        .filter((s) => s.type === 'SWING_LOW' && s.price < entry)
        .slice(-2)[0]?.price;
      if (recentLow) {
        const rawDist = entry - recentLow + atr * 0.25;
        slDistance = Math.min(Math.max(atr * 0.8, rawDist), atr * 4.0);
      }
    } else {
      const recentHigh = indicators.swingPoints
        .filter((s) => s.type === 'SWING_HIGH' && s.price > entry)
        .slice(-2)[0]?.price;
      if (recentHigh) {
        const rawDist = recentHigh - entry + atr * 0.25;
        slDistance = Math.min(Math.max(atr * 0.8, rawDist), atr * 4.0);
      }
    }
  } else if (strategy.stopLossMethod === 'SUPPORT_RESISTANCE') {
    if (direction === 'BUY' && indicators.summary.nearestSupport !== null) {
      const rawDist = Math.abs(entry - indicators.summary.nearestSupport) + atr * 0.35;
      slDistance = Math.min(Math.max(atr * 0.8, rawDist), atr * 4.0);
    } else if (direction === 'SELL' && indicators.summary.nearestResistance !== null) {
      const rawDist = Math.abs(indicators.summary.nearestResistance - entry) + atr * 0.35;
      slDistance = Math.min(Math.max(atr * 0.8, rawDist), atr * 4.0);
    }
  }

  slDistance = round2(Math.max(1.0, slDistance));

  const m1 = Math.max(1.0, strategy.tp1Multiplier);
  const m2 = Math.max(m1 + 0.4, strategy.tp2Multiplier, strategy.minRiskReward);
  const m3 = Math.max(m2 + 0.6, strategy.tp3Multiplier);

  if (direction === 'BUY') {
    const stopLoss = round2(entry - slDistance);
    const tp1 = round2(entry + slDistance * m1);
    const tp2 = round2(entry + slDistance * m2);
    const tp3 = round2(entry + slDistance * m3);

    return {
      stopLoss,
      tp1,
      tp2,
      tp3,
      invalidationConditions: [
        `Confirmed candle close below Stop Loss ($${stopLoss.toFixed(2)})`,
        indicators.summary.ema50
          ? `Sustained breakdown below EMA 50 ($${indicators.summary.ema50.toFixed(2)})`
          : 'Bearish Break of Structure (BOS) below active swing low',
      ],
    };
  } else {
    const stopLoss = round2(entry + slDistance);
    const tp1 = round2(entry - slDistance * m1);
    const tp2 = round2(entry - slDistance * m2);
    const tp3 = round2(entry - slDistance * m3);

    return {
      stopLoss,
      tp1,
      tp2,
      tp3,
      invalidationConditions: [
        `Confirmed candle close above Stop Loss ($${stopLoss.toFixed(2)})`,
        indicators.summary.ema50
          ? `Sustained breakout above EMA 50 ($${indicators.summary.ema50.toFixed(2)})`
          : 'Bullish Break of Structure (BOS) above active swing high',
      ],
    };
  }
}

/**
 * Main Deterministic Technical Signal Engine (Section 9).
 * Strictly evaluates the selected strategy on confirmed candles.
 * Never forces BUY or SELL when conditions are unmet or data is stale.
 */
export function evaluateTechnicalSignal(params: {
  symbol?: string;
  candles: OHLCVCandle[];
  htfCandles?: OHLCVCandle[];
  strategy: StrategyConfig;
  timeframe: Timeframe;
  provider: ProviderId;
  providerName: string;
  isDemo: boolean;
  isStale?: boolean;
}): TechnicalSignal {
  const {
    candles,
    htfCandles,
    strategy,
    timeframe,
    provider,
    providerName,
    isDemo,
    isStale = false,
  } = params;

  const symbol = params.symbol ?? 'XAU/USD';
  const nowMs = Date.now();
  const confirmedCandles = getConfirmedCandlesForAnalysis(candles);
  const latestCandle = confirmedCandles[confirmedCandles.length - 1];
  const dataTimestamp = latestCandle ? latestCandle.time : Math.floor(nowMs / 1000);
  const staleConfirmed = !latestCandle || nowMs/1000-(latestCandle.time+TIMEFRAME_METADATA[timeframe].seconds)>TIMEFRAME_METADATA[timeframe].staleThresholdSeconds;
  const expirationTimestamp = nowMs + strategy.validityDurationMinutes * 60_000;

  if (symbol !== 'XAU/USD') {
    const base = evaluateTechnicalSignal({...params,symbol:'XAU/USD',isStale:true});
    const point = computeConfluence(confirmedCandles,TIMEFRAME_METADATA[timeframe].seconds,Math.floor(nowMs/1000)).at(-1);
    const valid = !isStale && !staleConfirmed && point && point.action !== 'WAIT' && point.entry !== null && point.stop !== null && point.target1 !== null && point.target2 !== null;
    return {...base,symbol,strategyId:'goldvision-confluence',strategyName:'GoldVision 5-rule confluence',direction:valid?(point.action==='BUY'?'BUY':'SELL'):'NO_TRADE',entry:valid?point.entry:null,stopLoss:valid?point.stop:null,tp1:valid?point.target1:null,tp2:valid?point.target2:null,riskRewardTp1:valid?1:null,riskRewardTp2:valid?2:null,riskDollars:valid?Math.abs(point.entry!-point.stop!):null,confirmationTimeframe:timeframe,confirmations:(point?.rules??[]).filter(r=>r.passed).map((r,i)=>({ruleId:String(i),label:r.name,passed:true,required:true,actualValue:'Passed',expectedValue:'Passed',weight:1})),failedConditions:(point?.rules??[]).filter(r=>!r.passed).map((r,i)=>({ruleId:String(i),label:r.name,passed:false,required:true,actualValue:'Failed',expectedValue:'Passed',weight:1})),reasonSummary:valid?'Confirmed five-rule confluence on Twelve Data closed candles.':'WAIT: stale data or confluence requirements not satisfied.',confidenceCategory:valid?'HIGH_CONFLUENCE':'NO_SETUP',confidenceHeuristicScore:0,invalidationConditions:valid?['Confirmed close beyond the ATR stop level']:[]};
  }

  if (confirmedCandles.length < 30 || !latestCandle || isStale || staleConfirmed) {
    return {
      id: `sig-${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
      symbol,
      direction: 'NO_TRADE',
      entry: null,
      stopLoss: null,
      tp1: null,
      tp2: null,
      tp3: null,
      riskRewardTp1: null,
      riskRewardTp2: null,
      riskRewardTp3: null,
      riskDollars: null,
      strategyId: strategy.id,
      strategyName: strategy.name,
      timeframe,
      confirmationTimeframe: strategy.trendConfirmationTimeframe,
      confirmations: [],
      failedConditions: [],
      invalidationConditions: ['Data feed is stale or has fewer than 30 confirmed candles.'],
      confidenceCategory: 'NO_SETUP',
      confidenceHeuristicScore: 0,
      confidenceDisclaimer: HEURISTIC_DISCLAIMER,
      createdTimestamp: nowMs,
      dataTimestamp,
      expirationTimestamp,
      provider,
      providerName,
      isDemo,
      reasonSummary: isStale
        ? 'NO TRADE — Market data feed is stale; actionable signals are suspended until fresh data arrives.'
        : 'NO TRADE — Insufficient confirmed historical candles for indicator stabilization.',
      source: 'TECHNICAL_ENGINE',
    };
  }

  const indicators = computeAllIndicators(confirmedCandles, strategy.indicatorParams);
  const htfConfirmed = htfCandles ? getConfirmedCandlesForAnalysis(htfCandles) : undefined;
  const htfIndicators =
    htfConfirmed && htfConfirmed.length >= 30
      ? computeAllIndicators(htfConfirmed, strategy.indicatorParams)
      : undefined;

  const buyEvals = strategy.buyConditions.map((rule) =>
    evaluateSingleRule(rule, confirmedCandles, indicators, htfIndicators)
  );
  const sellEvals = strategy.sellConditions.map((rule) =>
    evaluateSingleRule(rule, confirmedCandles, indicators, htfIndicators)
  );

  const buyPassed = buyEvals.filter((e) => e.passed);
  const buyFailed = buyEvals.filter((e) => !e.passed);
  const buyRequiredMet = buyEvals.filter((e) => e.required).every((e) => e.passed);
  const buyWeightEarned = buyPassed.reduce((acc, e) => acc + e.weight, 0);
  const buyTotalWeight = buyEvals.reduce((acc, e) => acc + e.weight, 0) || 1;

  const sellPassed = sellEvals.filter((e) => e.passed);
  const sellFailed = sellEvals.filter((e) => !e.passed);
  const sellRequiredMet = sellEvals.filter((e) => e.required).every((e) => e.passed);
  const sellWeightEarned = sellPassed.reduce((acc, e) => acc + e.weight, 0);
  const sellTotalWeight = sellEvals.reduce((acc, e) => acc + e.weight, 0) || 1;

  const buyQualifies =
    buyRequiredMet && buyPassed.length >= strategy.minimumConfirmations && buyWeightEarned > sellWeightEarned;
  const sellQualifies =
    sellRequiredMet && sellPassed.length >= strategy.minimumConfirmations && sellWeightEarned > buyWeightEarned;

  let chosenDirection: SignalDirection = 'NO_TRADE';
  if (buyQualifies && !sellQualifies) {
    chosenDirection = 'BUY';
  } else if (sellQualifies && !buyQualifies) {
    chosenDirection = 'SELL';
  }

  if (chosenDirection === 'NO_TRADE') {
    // Show the side that was closer to qualifying so the user can inspect exact passed/failed rules
    const closerIsBuy = buyPassed.length >= sellPassed.length;
    const shownConfirmations = closerIsBuy ? buyPassed : sellPassed;
    const shownFailed = closerIsBuy ? buyFailed : sellFailed;

    return {
      id: `sig-${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
      symbol,
      direction: 'NO_TRADE',
      entry: null,
      stopLoss: null,
      tp1: null,
      tp2: null,
      tp3: null,
      riskRewardTp1: null,
      riskRewardTp2: null,
      riskRewardTp3: null,
      riskDollars: null,
      strategyId: strategy.id,
      strategyName: strategy.name,
      timeframe,
      confirmationTimeframe: strategy.trendConfirmationTimeframe,
      confirmations: shownConfirmations,
      failedConditions: shownFailed,
      invalidationConditions: [
        `Requires at least ${strategy.minimumConfirmations} confirmations and all mandatory rules for ${strategy.name}.`,
      ],
      confidenceCategory: 'NO_SETUP',
      confidenceHeuristicScore: Math.round(
        (Math.max(buyWeightEarned / buyTotalWeight, sellWeightEarned / sellTotalWeight)) * 55
      ),
      confidenceDisclaimer: HEURISTIC_DISCLAIMER,
      createdTimestamp: nowMs,
      dataTimestamp,
      expirationTimestamp,
      provider,
      providerName,
      isDemo,
      reasonSummary: `NO TRADE — ${shownConfirmations.length} of ${strategy.minimumConfirmations} required confirmations met (${shownFailed.length} unmet conditions).`,
      source: 'TECHNICAL_ENGINE',
    };
  }

  const entry = round2(latestCandle.close);
  const levels = calculateSignalPriceLevels(chosenDirection, entry, strategy, indicators);

  const validation = validateSignalPriceGeometry({
    direction: chosenDirection,
    entry,
    stopLoss: levels.stopLoss,
    tp1: levels.tp1,
    tp2: levels.tp2,
    tp3: levels.tp3,
    atr: indicators.summary.atr14,
    minRiskReward: strategy.minRiskReward,
  });

  if (!validation.isValid) {
    return {
      id: `sig-${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
      symbol,
      direction: 'NO_TRADE',
      entry: null,
      stopLoss: null,
      tp1: null,
      tp2: null,
      tp3: null,
      riskRewardTp1: null,
      riskRewardTp2: null,
      riskRewardTp3: null,
      riskDollars: null,
      strategyId: strategy.id,
      strategyName: strategy.name,
      timeframe,
      confirmationTimeframe: strategy.trendConfirmationTimeframe,
      confirmations: chosenDirection === 'BUY' ? buyPassed : sellPassed,
      failedConditions: [
        ...(chosenDirection === 'BUY' ? buyFailed : sellFailed),
        ...validation.errors.map((err, i) => ({
          ruleId: `geom-err-${i}`,
          label: 'Price Geometry & Risk/Reward Validation',
          passed: false,
          required: true,
          actualValue: err,
          expectedValue: `R:R >= ${strategy.minRiskReward}`,
          weight: 3,
        })),
      ],
      invalidationConditions: validation.errors,
      confidenceCategory: 'NO_SETUP',
      confidenceHeuristicScore: 30,
      confidenceDisclaimer: HEURISTIC_DISCLAIMER,
      createdTimestamp: nowMs,
      dataTimestamp,
      expirationTimestamp,
      provider,
      providerName,
      isDemo,
      reasonSummary: `NO TRADE — Setup rejected by price/R:R validator: ${validation.errors.join(' ')}`,
      source: 'TECHNICAL_ENGINE',
    };
  }

  const confirmations = chosenDirection === 'BUY' ? buyPassed : sellPassed;
  const failedConditions = chosenDirection === 'BUY' ? buyFailed : sellFailed;
  const ratio =
    chosenDirection === 'BUY'
      ? buyWeightEarned / buyTotalWeight
      : sellWeightEarned / sellTotalWeight;

  const heuristicScore = Math.min(98, Math.max(55, Math.round(ratio * 100)));
  let confidenceCategory: ConfidenceCategory = 'MODERATE_CONFLUENCE';
  if (heuristicScore >= 82 && failedConditions.length === 0) {
    confidenceCategory = 'HIGH_CONFLUENCE';
  } else if (heuristicScore < 68) {
    confidenceCategory = 'LOW_CONFLUENCE_WATCH';
  }

  return {
    id: `sig-${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
    symbol,
    direction: chosenDirection,
    entry,
    stopLoss: levels.stopLoss,
    tp1: levels.tp1,
    tp2: levels.tp2,
    tp3: levels.tp3,
    riskRewardTp1: validation.rrTp1,
    riskRewardTp2: validation.rrTp2,
    riskRewardTp3: validation.rrTp3,
    riskDollars: validation.riskDollars,
    strategyId: strategy.id,
    strategyName: strategy.name,
    timeframe,
    confirmationTimeframe: strategy.trendConfirmationTimeframe,
    confirmations,
    failedConditions,
    invalidationConditions: levels.invalidationConditions,
    confidenceCategory,
    confidenceHeuristicScore: heuristicScore,
    confidenceDisclaimer: HEURISTIC_DISCLAIMER,
    createdTimestamp: nowMs,
    dataTimestamp,
    expirationTimestamp,
    provider,
    providerName,
    isDemo,
    reasonSummary: `${chosenDirection} Setup (${strategy.name} on ${timeframe}) — ${confirmations.length} confirmations passed | Entry $${entry.toFixed(2)}, SL $${levels.stopLoss.toFixed(2)}, TP2 $${levels.tp2.toFixed(2)} (1:${validation.rrTp2} R:R).`,
    source: 'TECHNICAL_ENGINE',
  };
}

/**
 * Evaluates historical signal outcome against subsequent OHLC candles (Section 16).
 * CRITICAL RULE: For OHLC-only tracking, if both Stop Loss and a Take Profit level are touched
 * within the exact same candle, returns `AMBIGUOUS_SAME_CANDLE` rather than inventing intrabar order.
 */
export function evaluateHistoricalSignalOutcome(
  record: HistoricalSignalRecord,
  candles: OHLCVCandle[],
  nowMs: number = Date.now()
): { status: SignalOutcomeStatus; notes: string } {
  if (
    record.direction === 'NO_TRADE' ||
    record.entry === null ||
    record.stopLoss === null ||
    record.tp1 === null
  ) {
    return { status: 'NO_TRADE_LOG', notes: 'No actionable trade setup proposed.' };
  }

  // Filter candles strictly AFTER the signal's creation/data timestamp
  const subsequentCandles = candles.filter((c) => c.time > record.dataTimestamp);

  let highestTpReached: 'TP1_REACHED' | 'TP2_REACHED' | 'TP3_REACHED' | null = null;

  for (const candle of subsequentCandles) {
    if (record.direction === 'BUY') {
      const slTouched = candle.low <= record.stopLoss;
      const tp1Touched = candle.high >= record.tp1;
      const tp2Touched = record.tp2 !== null && candle.high >= record.tp2;
      const tp3Touched = record.tp3 !== null && candle.high >= record.tp3;

      // Both SL and TP touched in the exact same OHLC candle -> Ambiguous!
      if (slTouched && tp1Touched) {
        return {
          status: 'AMBIGUOUS_SAME_CANDLE',
          notes: `Candle at ${new Date(candle.time * 1000).toISOString()} spanned both SL ($${record.stopLoss.toFixed(2)}) and TP ($${record.tp1.toFixed(2)}). Intrabar tick order cannot be determined from OHLC alone.`,
        };
      }

      if (slTouched) {
        return {
          status: highestTpReached ?? 'STOP_LOSS_HIT',
          notes: highestTpReached
            ? `${highestTpReached} achieved prior to pullback to SL.`
            : `Stop Loss ($${record.stopLoss.toFixed(2)}) touched at ${new Date(candle.time * 1000).toISOString()}.`,
        };
      }

      if (tp3Touched) {
        return {
          status: 'TP3_REACHED',
          notes: `TP3 ($${record.tp3!.toFixed(2)}) reached at ${new Date(candle.time * 1000).toISOString()}.`,
        };
      }
      if (tp2Touched) {
        highestTpReached = 'TP2_REACHED';
      } else if (tp1Touched && !highestTpReached) {
        highestTpReached = 'TP1_REACHED';
      }
    } else if (record.direction === 'SELL') {
      const slTouched = candle.high >= record.stopLoss;
      const tp1Touched = candle.low <= record.tp1;
      const tp2Touched = record.tp2 !== null && candle.low <= record.tp2;
      const tp3Touched = record.tp3 !== null && candle.low <= record.tp3;

      if (slTouched && tp1Touched) {
        return {
          status: 'AMBIGUOUS_SAME_CANDLE',
          notes: `Candle at ${new Date(candle.time * 1000).toISOString()} spanned both SL ($${record.stopLoss.toFixed(2)}) and TP ($${record.tp1.toFixed(2)}). Intrabar tick order cannot be determined from OHLC alone.`,
        };
      }

      if (slTouched) {
        return {
          status: highestTpReached ?? 'STOP_LOSS_HIT',
          notes: highestTpReached
            ? `${highestTpReached} achieved prior to reversal to SL.`
            : `Stop Loss ($${record.stopLoss.toFixed(2)}) touched at ${new Date(candle.time * 1000).toISOString()}.`,
        };
      }

      if (tp3Touched) {
        return {
          status: 'TP3_REACHED',
          notes: `TP3 ($${record.tp3!.toFixed(2)}) reached at ${new Date(candle.time * 1000).toISOString()}.`,
        };
      }
      if (tp2Touched) {
        highestTpReached = 'TP2_REACHED';
      } else if (tp1Touched && !highestTpReached) {
        highestTpReached = 'TP1_REACHED';
      }
    }
  }

  if (highestTpReached) {
    return {
      status: highestTpReached,
      notes: `${highestTpReached.replace('_', ' ')} confirmed on subsequent candles.`,
    };
  }

  if (nowMs >= record.expirationTimestamp) {
    return {
      status: 'EXPIRED',
      notes: 'Signal validity window expired before reaching target or stop loss.',
    };
  }

  return {
    status: 'PENDING',
    notes: 'Proposed setup remains active within validity window.',
  };
}
