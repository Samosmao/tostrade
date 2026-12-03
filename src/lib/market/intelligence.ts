import { computeConfluence } from '@/lib/indicators/confluence';
import { computeAllIndicators } from '@/lib/indicators/engine';
import { TIMEFRAME_METADATA, type OHLCVCandle, type Timeframe } from '@/types/market';

export const INTELLIGENCE_TIMEFRAMES = ['M1', 'M5', 'M15', 'H1', 'H4'] as const;
export type IntelligenceTimeframe = (typeof INTELLIGENCE_TIMEFRAMES)[number];

export interface CandleValidationReport {
  valid: boolean;
  isStale: boolean;
  hasMissingCandles: boolean;
  missingGapCount: number;
  hasTimestampOrderError: boolean;
  latestCandleTime: number | null;
  ageSeconds: number | null;
  confirmedCount: number;
  reasons: string[];
}

export interface TimeframeIntelligence {
  timeframe: IntelligenceTimeframe;
  available: boolean;
  action: 'BUY' | 'SELL' | 'WAIT';
  regime: string;
  sentiment: number;
  atr: number | null;
  rsi14: number | null;
  nearestSupport: number | null;
  nearestResistance: number | null;
  validation: CandleValidationReport;
}

export interface EdgeScoreResult {
  edgeScore: number; // 0-100 TradeFrame-style confluence score
  dominantDirection: 'BUY' | 'SELL' | 'WAIT';
  agreementRatio: number;
  reasons: string[];
}

export function validateCandleSeries(
  candles: readonly OHLCVCandle[],
  timeframe: Timeframe,
  nowSeconds = Math.floor(Date.now() / 1000)
): CandleValidationReport {
  const meta = TIMEFRAME_METADATA[timeframe];
  const reasons: string[] = [];
  const confirmed = candles.filter((c) => c.isConfirmed && c.time + meta.seconds <= nowSeconds);

  if (confirmed.length < 30) {
    reasons.push(`Insufficient confirmed ${timeframe} candles (${confirmed.length} < 30).`);
  }

  let hasTimestampOrderError = false;
  let missingGapCount = 0;

  for (let i = 1; i < confirmed.length; i++) {
    const prev = confirmed[i - 1]!;
    const curr = confirmed[i]!;
    if (curr.time <= prev.time) {
      hasTimestampOrderError = true;
    } else if (curr.time - prev.time > meta.seconds * 1.5) {
      // Allow weekend gap (Fri 21:00 UTC -> Sun 22:00 UTC ~ 49h) on intraday frames
      const delta = curr.time - prev.time;
      if (delta < 45 * 3600) {
        missingGapCount += 1;
      }
    }
  }

  if (hasTimestampOrderError) {
    reasons.push(`Non-monotonic timestamps detected on ${timeframe}.`);
  }
  if (missingGapCount > 3) {
    reasons.push(`Detected ${missingGapCount} missing candle gaps on ${timeframe}.`);
  }

  const latest = confirmed.at(-1) ?? null;
  const ageSeconds = latest ? nowSeconds - (latest.time + meta.seconds) : null;
  const isStale = ageSeconds === null || ageSeconds > meta.staleThresholdSeconds;

  if (isStale) {
    reasons.push(
      ageSeconds === null
        ? `No confirmed ${timeframe} candles available.`
        : `${timeframe} data is stale (${ageSeconds}s > ${meta.staleThresholdSeconds}s).`
    );
  }

  return {
    valid: reasons.length === 0,
    isStale,
    hasMissingCandles: missingGapCount > 3,
    missingGapCount,
    hasTimestampOrderError,
    latestCandleTime: latest?.time ?? null,
    ageSeconds,
    confirmedCount: confirmed.length,
    reasons,
  };
}

export function detectSourceDisagreement(
  primaryPrice: number,
  secondaryPrice: number | null | undefined,
  maxDeviationUsd = 5.0
): { disagreed: boolean; deviationUsd: number } {
  if (
    secondaryPrice === null ||
    secondaryPrice === undefined ||
    !Number.isFinite(secondaryPrice) ||
    secondaryPrice <= 0
  ) {
    return { disagreed: false, deviationUsd: 0 };
  }
  const deviationUsd = Number(Math.abs(primaryPrice - secondaryPrice).toFixed(2));
  return {
    disagreed: deviationUsd > maxDeviationUsd,
    deviationUsd,
  };
}

export function evaluateTimeframeIntelligence(
  timeframe: IntelligenceTimeframe,
  candles: readonly OHLCVCandle[],
  nowSeconds = Math.floor(Date.now() / 1000)
): TimeframeIntelligence {
  const meta = TIMEFRAME_METADATA[timeframe];
  const validation = validateCandleSeries(candles, timeframe, nowSeconds);
  const confirmed = candles.filter((c) => c.isConfirmed && c.time + meta.seconds <= nowSeconds);

  if (!confirmed.length) {
    return {
      timeframe,
      available: false,
      action: 'WAIT',
      regime: 'unknown',
      sentiment: 0,
      atr: null,
      rsi14: null,
      nearestSupport: null,
      nearestResistance: null,
      validation,
    };
  }

  const confluence = computeConfluence(confirmed, meta.seconds, nowSeconds).at(-1);
  const indicators = computeAllIndicators(confirmed, { priceUnit: 0.01 }).summary;

  return {
    timeframe,
    available: validation.valid,
    action: (validation.valid && confluence && (confluence.action === 'BUY' || confluence.action === 'SELL') ? confluence.action : 'WAIT') as 'BUY' | 'SELL' | 'WAIT',
    regime: confluence?.regime ?? 'unknown',
    sentiment: confluence?.sentiment ?? 0,
    atr: indicators.atr14,
    rsi14: indicators.rsi14,
    nearestSupport: indicators.nearestSupport,
    nearestResistance: indicators.nearestResistance,
    validation,
  };
}

export function computeEdgeScore(frames: readonly TimeframeIntelligence[]): EdgeScoreResult {
  const availableFrames = frames.filter((f) => f.available);
  if (availableFrames.length === 0) {
    return {
      edgeScore: 0,
      dominantDirection: 'WAIT',
      agreementRatio: 0,
      reasons: ['No validated timeframes available; Edge Score is 0.'],
    };
  }

  const buyCount = availableFrames.filter((f) => f.action === 'BUY').length;
  const sellCount = availableFrames.filter((f) => f.action === 'SELL').length;
  const dominantCount = Math.max(buyCount, sellCount);
  const dominantDirection: 'BUY' | 'SELL' | 'WAIT' =
    buyCount > sellCount && buyCount >= 2
      ? 'BUY'
      : sellCount > buyCount && sellCount >= 2
        ? 'SELL'
        : 'WAIT';

  const agreementRatio = dominantCount / availableFrames.length;
  const avgAbsSentiment =
    availableFrames.reduce((acc, f) => acc + Math.abs(f.sentiment), 0) / availableFrames.length;

  // Higher timeframes (H1, H4) carry extra structural weight
  const htfBoost = availableFrames
    .filter((f) => (f.timeframe === 'H1' || f.timeframe === 'H4') && f.action === dominantDirection)
    .length * 8;

  const rawScore = Math.round(agreementRatio * 55 + (avgAbsSentiment / 100) * 29 + htfBoost);
  const edgeScore = Math.max(0, Math.min(100, dominantDirection === 'WAIT' ? Math.min(rawScore, 45) : rawScore));

  const reasons = [
    `${availableFrames.length}/${frames.length} timeframes validated (${INTELLIGENCE_TIMEFRAMES.join(', ')}).`,
    `Directional alignment: ${buyCount} BUY, ${sellCount} SELL, ${availableFrames.length - buyCount - sellCount} WAIT.`,
    `Computed TradeFrame Edge Score: ${edgeScore}/100.`,
  ];

  return {
    edgeScore,
    dominantDirection,
    agreementRatio: Number(agreementRatio.toFixed(2)),
    reasons,
  };
}
