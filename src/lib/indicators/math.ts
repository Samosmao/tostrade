import {
  ADXPoint,
  BollingerBandPoint,
  IchimokuPoint,
  MACDPoint,
  PivotLevels,
  PreviousDayLevels,
  StochasticPoint,
  SupertrendPoint,
  TimeValuePoint,
} from '@/types/indicators';
import { OHLCVCandle } from '@/types/market';

function round2(val: number): number {
  return Number(val.toFixed(8));
}

/**
 * Simple Moving Average (SMA)
 */
export function calculateSMA(candles: OHLCVCandle[], period: number): TimeValuePoint[] {
  if (period < 1 || candles.length < period) return [];
  const result: TimeValuePoint[] = [];
  let sum = 0;

  for (let i = 0; i < candles.length; i++) {
    sum += candles[i]!.close;
    if (i >= period) {
      sum -= candles[i - period]!.close;
    }
    if (i >= period - 1) {
      result.push({
        time: candles[i]!.time,
        value: round2(sum / period),
      });
    }
  }
  return result;
}

/**
 * Exponential Moving Average (EMA)
 */
export function calculateEMA(candles: OHLCVCandle[], period: number): TimeValuePoint[] {
  if (period < 1 || candles.length < period) return [];
  const result: TimeValuePoint[] = [];
  const k = 2 / (period + 1);

  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += candles[i]!.close;
  }
  let prevEma = sum / period;
  result.push({
    time: candles[period - 1]!.time,
    value: round2(prevEma),
  });

  for (let i = period; i < candles.length; i++) {
    const close = candles[i]!.close;
    prevEma = close * k + prevEma * (1 - k);
    result.push({
      time: candles[i]!.time,
      value: round2(prevEma),
    });
  }
  return result;
}

/**
 * Helper: EMA on arbitrary numeric array
 */
function calculateNumericEMA(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out: number[] = [];
  let ema = values[0]!;
  out.push(ema);
  for (let i = 1; i < values.length; i++) {
    ema = values[i]! * k + ema * (1 - k);
    out.push(ema);
  }
  return out;
}

/**
 * Wilder's Average True Range (ATR)
 */
export function calculateATR(candles: OHLCVCandle[], period = 14): TimeValuePoint[] {
  if (candles.length < 2) return [];
  const trValues: number[] = [];

  for (let i = 0; i < candles.length; i++) {
    const curr = candles[i]!;
    if (i === 0) {
      trValues.push(curr.high - curr.low);
    } else {
      const prevClose = candles[i - 1]!.close;
      const tr = Math.max(
        curr.high - curr.low,
        Math.abs(curr.high - prevClose),
        Math.abs(curr.low - prevClose)
      );
      trValues.push(tr);
    }
  }

  if (candles.length < period) return [];
  const result: TimeValuePoint[] = [];
  let atr = trValues.slice(0, period).reduce((a, b) => a + b, 0) / period;
  result.push({ time: candles[period - 1]!.time, value: round2(atr) });

  for (let i = period; i < candles.length; i++) {
    atr = (atr * (period - 1) + trValues[i]!) / period;
    result.push({ time: candles[i]!.time, value: round2(atr) });
  }
  return result;
}

/**
 * Relative Strength Index (RSI) using Wilder's smoothing
 */
export function calculateRSI(candles: OHLCVCandle[], period = 14): TimeValuePoint[] {
  if (candles.length <= period) return [];
  const result: TimeValuePoint[] = [];

  let avgGain = 0;
  let avgLoss = 0;

  for (let i = 1; i <= period; i++) {
    const diff = candles[i]!.close - candles[i - 1]!.close;
    if (diff > 0) avgGain += diff;
    else avgLoss += Math.abs(diff);
  }

  avgGain /= period;
  avgLoss /= period;

  const computeRsiVal = (gain: number, loss: number) => {
    if (loss === 0) return 100;
    const rs = gain / loss;
    return round2(100 - 100 / (1 + rs));
  };

  result.push({
    time: candles[period]!.time,
    value: computeRsiVal(avgGain, avgLoss),
  });

  for (let i = period + 1; i < candles.length; i++) {
    const diff = candles[i]!.close - candles[i - 1]!.close;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;

    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;

    result.push({
      time: candles[i]!.time,
      value: computeRsiVal(avgGain, avgLoss),
    });
  }

  return result;
}

/**
 * MACD (Moving Average Convergence Divergence)
 */
export function calculateMACD(
  candles: OHLCVCandle[],
  fastPeriod = 12,
  slowPeriod = 26,
  signalPeriod = 9
): MACDPoint[] {
  if (candles.length < slowPeriod + signalPeriod) return [];
  const closes = candles.map((c) => c.close);
  const fastEma = calculateNumericEMA(closes, fastPeriod);
  const slowEma = calculateNumericEMA(closes, slowPeriod);

  const macdLine: number[] = [];
  for (let i = 0; i < closes.length; i++) {
    macdLine.push(fastEma[i]! - slowEma[i]!);
  }

  const signalLine = calculateNumericEMA(macdLine, signalPeriod);
  const result: MACDPoint[] = [];

  for (let i = slowPeriod - 1; i < candles.length; i++) {
    const m = round2(macdLine[i]!);
    const s = round2(signalLine[i]!);
    result.push({
      time: candles[i]!.time,
      macd: m,
      signal: s,
      histogram: round2(m - s),
    });
  }
  return result;
}

/**
 * Stochastic Oscillator (%K, %D)
 */
export function calculateStochastic(
  candles: OHLCVCandle[],
  kPeriod = 14,
  dPeriod = 3,
  smoothK = 3
): StochasticPoint[] {
  if (candles.length < kPeriod + dPeriod) return [];
  const rawK: Array<{ time: number; k: number }> = [];

  for (let i = kPeriod - 1; i < candles.length; i++) {
    let highestHigh = -Infinity;
    let lowestLow = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      if (candles[j]!.high > highestHigh) highestHigh = candles[j]!.high;
      if (candles[j]!.low < lowestLow) lowestLow = candles[j]!.low;
    }
    const range = highestHigh - lowestLow;
    const k = range > 0 ? ((candles[i]!.close - lowestLow) / range) * 100 : 50;
    rawK.push({ time: candles[i]!.time, k });
  }

  // Smooth %K
  const smoothedK: Array<{ time: number; k: number }> = [];
  for (let i = smoothK - 1; i < rawK.length; i++) {
    let sum = 0;
    for (let j = i - smoothK + 1; j <= i; j++) sum += rawK[j]!.k;
    smoothedK.push({ time: rawK[i]!.time, k: sum / smoothK });
  }

  // %D (SMA of smoothed %K)
  const result: StochasticPoint[] = [];
  for (let i = dPeriod - 1; i < smoothedK.length; i++) {
    let sumD = 0;
    for (let j = i - dPeriod + 1; j <= i; j++) sumD += smoothedK[j]!.k;
    result.push({
      time: smoothedK[i]!.time,
      k: round2(smoothedK[i]!.k),
      d: round2(sumD / dPeriod),
    });
  }
  return result;
}

/**
 * Stochastic RSI
 */
export function calculateStochRSI(
  candles: OHLCVCandle[],
  rsiPeriod = 14,
  stochPeriod = 14,
  smoothK = 3,
  smoothD = 3
): StochasticPoint[] {
  const rsiSeries = calculateRSI(candles, rsiPeriod);
  if (rsiSeries.length < stochPeriod + smoothK + smoothD) return [];

  const rawK: Array<{ time: number; k: number }> = [];
  for (let i = stochPeriod - 1; i < rsiSeries.length; i++) {
    let minRsi = Infinity;
    let maxRsi = -Infinity;
    for (let j = i - stochPeriod + 1; j <= i; j++) {
      const v = rsiSeries[j]!.value;
      if (v < minRsi) minRsi = v;
      if (v > maxRsi) maxRsi = v;
    }
    const range = maxRsi - minRsi;
    const k = range > 0 ? ((rsiSeries[i]!.value - minRsi) / range) * 100 : 50;
    rawK.push({ time: rsiSeries[i]!.time, k });
  }

  const kSeries: Array<{ time: number; k: number }> = [];
  for (let i = smoothK - 1; i < rawK.length; i++) {
    let sum = 0;
    for (let j = i - smoothK + 1; j <= i; j++) sum += rawK[j]!.k;
    kSeries.push({ time: rawK[i]!.time, k: sum / smoothK });
  }

  const out: StochasticPoint[] = [];
  for (let i = smoothD - 1; i < kSeries.length; i++) {
    let sumD = 0;
    for (let j = i - smoothD + 1; j <= i; j++) sumD += kSeries[j]!.k;
    out.push({
      time: kSeries[i]!.time,
      k: round2(kSeries[i]!.k),
      d: round2(sumD / smoothD),
    });
  }
  return out;
}

/**
 * Wilder's Average Directional Index (ADX, +DI, -DI)
 */
export function calculateADX(candles: OHLCVCandle[], period = 14): ADXPoint[] {
  if (candles.length < period * 2 + 1) return [];

  const tr: number[] = [0];
  const plusDM: number[] = [0];
  const minusDM: number[] = [0];

  for (let i = 1; i < candles.length; i++) {
    const curr = candles[i]!;
    const prev = candles[i - 1]!;
    const upMove = curr.high - prev.high;
    const downMove = prev.low - curr.low;

    plusDM.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDM.push(downMove > upMove && downMove > 0 ? downMove : 0);
    tr.push(
      Math.max(
        curr.high - curr.low,
        Math.abs(curr.high - prev.close),
        Math.abs(curr.low - prev.close)
      )
    );
  }

  let smoothTR = 0;
  let smoothPlusDM = 0;
  let smoothMinusDM = 0;

  for (let i = 1; i <= period; i++) {
    smoothTR += tr[i]!;
    smoothPlusDM += plusDM[i]!;
    smoothMinusDM += minusDM[i]!;
  }

  const dxValues: Array<{ time: number; plusDI: number; minusDI: number; dx: number }> = [];

  for (let i = period; i < candles.length; i++) {
    if (i > period) {
      smoothTR = smoothTR - smoothTR / period + tr[i]!;
      smoothPlusDM = smoothPlusDM - smoothPlusDM / period + plusDM[i]!;
      smoothMinusDM = smoothMinusDM - smoothMinusDM / period + minusDM[i]!;
    }
    const pDI = smoothTR > 0 ? (smoothPlusDM / smoothTR) * 100 : 0;
    const mDI = smoothTR > 0 ? (smoothMinusDM / smoothTR) * 100 : 0;
    const diSum = pDI + mDI;
    const dx = diSum > 0 ? (Math.abs(pDI - mDI) / diSum) * 100 : 0;
    dxValues.push({ time: candles[i]!.time, plusDI: pDI, minusDI: mDI, dx });
  }

  if (dxValues.length < period) return [];
  let adx = dxValues.slice(0, period).reduce((acc, d) => acc + d.dx, 0) / period;
  const result: ADXPoint[] = [
    {
      time: dxValues[period - 1]!.time,
      adx: round2(adx),
      plusDI: round2(dxValues[period - 1]!.plusDI),
      minusDI: round2(dxValues[period - 1]!.minusDI),
    },
  ];

  for (let i = period; i < dxValues.length; i++) {
    adx = (adx * (period - 1) + dxValues[i]!.dx) / period;
    result.push({
      time: dxValues[i]!.time,
      adx: round2(adx),
      plusDI: round2(dxValues[i]!.plusDI),
      minusDI: round2(dxValues[i]!.minusDI),
    });
  }
  return result;
}

/**
 * Bollinger Bands (Middle SMA, Upper/Lower StdDev bands, Bandwidth, %B)
 */
export function calculateBollingerBands(
  candles: OHLCVCandle[],
  period = 20,
  stdDevMultiplier = 2
): BollingerBandPoint[] {
  if (candles.length < period) return [];
  const result: BollingerBandPoint[] = [];

  for (let i = period - 1; i < candles.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      sum += candles[j]!.close;
    }
    const mean = sum / period;

    let sqDiffSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const diff = candles[j]!.close - mean;
      sqDiffSum += diff * diff;
    }
    const stdDev = Math.sqrt(sqDiffSum / period);
    const upper = round2(mean + stdDevMultiplier * stdDev);
    const lower = round2(mean - stdDevMultiplier * stdDev);
    const middle = round2(mean);
    const bandwidth = middle > 0 ? round2(((upper - lower) / middle) * 100) : 0;
    const range = upper - lower;
    const percentB = range > 0 ? round2((candles[i]!.close - lower) / range) : 0.5;

    result.push({
      time: candles[i]!.time,
      upper,
      middle,
      lower,
      bandwidth,
      percentB,
    });
  }
  return result;
}

/**
 * Supertrend Indicator
 */
export function calculateSupertrend(
  candles: OHLCVCandle[],
  period = 10,
  multiplier = 3
): SupertrendPoint[] {
  const atrSeries = calculateATR(candles, period);
  if (atrSeries.length === 0) return [];

  const atrByTime = new Map<number, number>(atrSeries.map((a) => [a.time, a.value]));
  const result: SupertrendPoint[] = [];

  let prevFinalUpper = 0;
  let prevFinalLower = 0;
  let prevDirection: 1 | -1 = 1;
  let prevClose = 0;
  let initialized = false;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]!;
    const atr = atrByTime.get(c.time);
    if (atr === undefined) continue;

    const hl2 = (c.high + c.low) / 2;
    const basicUpper = hl2 + multiplier * atr;
    const basicLower = hl2 - multiplier * atr;

    if (!initialized) {
      prevFinalUpper = basicUpper;
      prevFinalLower = basicLower;
      prevDirection = c.close >= hl2 ? 1 : -1;
      prevClose = c.close;
      initialized = true;
      result.push({
        time: c.time,
        value: round2(prevDirection === 1 ? prevFinalLower : prevFinalUpper),
        direction: prevDirection,
        upperBand: round2(prevFinalUpper),
        lowerBand: round2(prevFinalLower),
      });
      continue;
    }

    const finalUpper =
      basicUpper < prevFinalUpper || prevClose > prevFinalUpper ? basicUpper : prevFinalUpper;
    const finalLower =
      basicLower > prevFinalLower || prevClose < prevFinalLower ? basicLower : prevFinalLower;

    let direction: 1 | -1 = prevDirection;
    if (prevDirection === -1 && c.close > prevFinalUpper) {
      direction = 1;
    } else if (prevDirection === 1 && c.close < prevFinalLower) {
      direction = -1;
    }

    const value = direction === 1 ? finalLower : finalUpper;

    result.push({
      time: c.time,
      value: round2(value),
      direction,
      upperBand: round2(finalUpper),
      lowerBand: round2(finalLower),
    });

    prevFinalUpper = finalUpper;
    prevFinalLower = finalLower;
    prevDirection = direction;
    prevClose = c.close;
  }

  return result;
}

/**
 * Ichimoku Kinko Hyo (9, 26, 52)
 */
export function calculateIchimoku(
  candles: OHLCVCandle[],
  conversionPeriod = 9,
  basePeriod = 26,
  spanBPeriod = 52
): IchimokuPoint[] {
  if (candles.length < basePeriod) return [];

  const getDonchianMid = (endIdx: number, len: number): number | null => {
    if (endIdx < len - 1) return null;
    let high = -Infinity;
    let low = Infinity;
    for (let i = endIdx - len + 1; i <= endIdx; i++) {
      if (candles[i]!.high > high) high = candles[i]!.high;
      if (candles[i]!.low < low) low = candles[i]!.low;
    }
    return round2((high + low) / 2);
  };

  return candles.map((c, idx) => {
    const tenkanSen = getDonchianMid(idx, conversionPeriod);
    const kijunSen = getDonchianMid(idx, basePeriod);
    const senkouSpanA =
      tenkanSen !== null && kijunSen !== null ? round2((tenkanSen + kijunSen) / 2) : null;
    const senkouSpanB = getDonchianMid(idx, spanBPeriod);
    const chikouSpan = c.close;

    return {
      time: c.time,
      tenkanSen,
      kijunSen,
      senkouSpanA,
      senkouSpanB,
      chikouSpan,
    };
  });
}

/**
 * Session VWAP — calculated ONLY when sufficient positive volume exists in the candle feed.
 */
export function calculateConditionalVWAP(candles: OHLCVCandle[]): {
  available: boolean;
  points: TimeValuePoint[];
} {
  if (candles.length === 0) return { available: false, points: [] };

  const barsWithPositiveVolume = candles.filter((c) => (c.volume ?? 0) > 0).length;
  const coverageRatio = barsWithPositiveVolume / candles.length;

  // Section 7 requirement: "VWAP only when sufficient and appropriate volume data is available"
  if (coverageRatio < 0.7) {
    return { available: false, points: [] };
  }

  const points: TimeValuePoint[] = [];
  let currentDayKey = '';
  let cumPV = 0;
  let cumVol = 0;

  for (const c of candles) {
    const dayKey = new Date(c.time * 1000).toISOString().slice(0, 10);
    if (dayKey !== currentDayKey) {
      currentDayKey = dayKey;
      cumPV = 0;
      cumVol = 0;
    }
    const typicalPrice = (c.high + c.low + c.close) / 3;
    const vol = c.volume && c.volume > 0 ? c.volume : 1;
    cumPV += typicalPrice * vol;
    cumVol += vol;
    points.push({
      time: c.time,
      value: round2(cumPV / cumVol),
    });
  }

  return { available: true, points };
}

/**
 * Classic Floor Pivot Points & Previous Day High/Low (PDH / PDL)
 */
export function calculatePivotsAndPrevDay(candles: OHLCVCandle[]): {
  pivotPoints: PivotLevels | null;
  prevDayLevels: PreviousDayLevels | null;
} {
  if (candles.length < 10) {
    return { pivotPoints: null, prevDayLevels: null };
  }

  // Group candles by UTC date
  const byDay = new Map<string, OHLCVCandle[]>();
  for (const c of candles) {
    const dayKey = new Date(c.time * 1000).toISOString().slice(0, 10);
    const list = byDay.get(dayKey) ?? [];
    list.push(c);
    byDay.set(dayKey, list);
  }

  const days = Array.from(byDay.keys()).sort();
  let refCandles: OHLCVCandle[];

  if (days.length >= 2) {
    const prevDayKey = days[days.length - 2]!;
    refCandles = byDay.get(prevDayKey)!;
  } else {
    // Fallback to first half of available series if single-day intraday window
    refCandles = candles.slice(0, Math.floor(candles.length / 2));
  }

  const high = round2(Math.max(...refCandles.map((c) => c.high)));
  const low = round2(Math.min(...refCandles.map((c) => c.low)));
  const close = round2(refCandles[refCandles.length - 1]!.close);

  const pivot = round2((high + low + close) / 3);
  const range = high - low;
  const r1 = round2(2 * pivot - low);
  const s1 = round2(2 * pivot - high);
  const r2 = round2(pivot + range);
  const s2 = round2(pivot - range);
  const r3 = round2(high + 2 * (pivot - low));
  const s3 = round2(low - 2 * (high - pivot));

  return {
    pivotPoints: { pivot, r1, r2, r3, s1, s2, s3 },
    prevDayLevels: { high, low, close },
  };
}
