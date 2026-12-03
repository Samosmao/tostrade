import {
  FairValueGapZone,
  OrderBlockZone,
  StructureBreakEvent,
  SupportResistanceZone,
  SwingPoint,
} from '@/types/indicators';
import { OHLCVCandle } from '@/types/market';

function round2(n: number): number {
  return Number(n.toFixed(8));
}

/**
 * Detects fractal Swing Highs and Swing Lows and labels them with
 * Higher High (HH), Lower High (LH), Higher Low (HL), or Lower Low (LL).
 */
export function detectSwingPointsAndStructureLabels(
  candles: OHLCVCandle[],
  leftRightBars = 3
): SwingPoint[] {
  if (candles.length < leftRightBars * 2 + 1) return [];

  const swings: SwingPoint[] = [];
  let prevSwingHighPrice: number | null = null;
  let prevSwingLowPrice: number | null = null;

  for (let i = leftRightBars; i < candles.length - leftRightBars; i++) {
    const curr = candles[i]!;
    let isHigh = true;
    let isLow = true;

    for (let j = i - leftRightBars; j <= i + leftRightBars; j++) {
      if (j === i) continue;
      if (candles[j]!.high >= curr.high) isHigh = false;
      if (candles[j]!.low <= curr.low) isLow = false;
    }

    if (isHigh) {
      let label: 'HH' | 'LH' | undefined;
      if (prevSwingHighPrice !== null) {
        label = curr.high >= prevSwingHighPrice ? 'HH' : 'LH';
      }
      prevSwingHighPrice = curr.high;
      swings.push({
        time: curr.time,
        price: round2(curr.high),
        index: i,
        type: 'SWING_HIGH',
        structureLabel: label,
      });
    }

    if (isLow) {
      let label: 'HL' | 'LL' | undefined;
      if (prevSwingLowPrice !== null) {
        label = curr.low >= prevSwingLowPrice ? 'HL' : 'LL';
      }
      prevSwingLowPrice = curr.low;
      swings.push({
        time: curr.time,
        price: round2(curr.low),
        index: i,
        type: 'SWING_LOW',
        structureLabel: label,
      });
    }
  }

  return swings;
}

/**
 * Detects Break of Structure (BOS) and Change of Character (CHoCH) events
 * based on candle closes breaking the most recent active Swing High or Swing Low.
 */
export function detectStructureBreaks(
  candles: OHLCVCandle[],
  swings: SwingPoint[]
): StructureBreakEvent[] {
  if (candles.length < 10 || swings.length < 2) return [];

  const events: StructureBreakEvent[] = [];
  let currentTrend: 'BULLISH' | 'BEARISH' | 'NEUTRAL' = 'NEUTRAL';

  let activeHigh: SwingPoint | null = null;
  let activeLow: SwingPoint | null = null;
  let brokenHighTime = -1;
  let brokenLowTime = -1;

  const swingsByIndex = new Map<number, SwingPoint[]>();
  for (const s of swings) {
    const list = swingsByIndex.get(s.index) ?? [];
    list.push(s);
    swingsByIndex.set(s.index, list);
  }

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]!;

    // Register swing points that have matured (3 bars after their pivot index)
    const matured = swingsByIndex.get(i - 3);
    if (matured) {
      for (const s of matured) {
        if (s.type === 'SWING_HIGH') activeHigh = s;
        if (s.type === 'SWING_LOW') activeLow = s;
      }
    }

    if (activeHigh && activeHigh.time !== brokenHighTime && c.close > activeHigh.price) {
      const eventType: 'BOS' | 'CHOCH' = currentTrend === 'BEARISH' ? 'CHOCH' : 'BOS';
      events.push({
        time: c.time,
        fromTime: activeHigh.time,
        level: activeHigh.price,
        type: eventType,
        direction: 'BULLISH',
        description: `Bullish ${eventType} above ${activeHigh.price.toFixed(2)}`,
      });
      brokenHighTime = activeHigh.time;
      currentTrend = 'BULLISH';
    }

    if (activeLow && activeLow.time !== brokenLowTime && c.close < activeLow.price) {
      const eventType: 'BOS' | 'CHOCH' = currentTrend === 'BULLISH' ? 'CHOCH' : 'BOS';
      events.push({
        time: c.time,
        fromTime: activeLow.time,
        level: activeLow.price,
        type: eventType,
        direction: 'BEARISH',
        description: `Bearish ${eventType} below ${activeLow.price.toFixed(2)}`,
      });
      brokenLowTime = activeLow.time;
      currentTrend = 'BEARISH';
    }
  }

  return events.slice(-16);
}

/**
 * Detects 3-candle ICT Fair Value Gaps (FVGs) and tracks whether subsequent price action
 * has mitigated at least 50% (consequent encroachment) of the imbalance.
 */
export function detectFairValueGaps(candles: OHLCVCandle[]): FairValueGapZone[] {
  if (candles.length < 5) return [];

  const zones: FairValueGapZone[] = [];

  for (let i = 2; i < candles.length; i++) {
    const c1 = candles[i - 2]!;
    const c2 = candles[i - 1]!;
    const c3 = candles[i]!;

    // Bullish FVG: c3.low > c1.high with strong bullish middle displacement candle
    if (c3.low - c1.high >= 0.4 && c2.close > c2.open) {
      const top = round2(c3.low);
      const bottom = round2(c1.high);
      const midpoint = round2((top + bottom) / 2);

      let mitigated = false;
      let endTime = candles[candles.length - 1]!.time;
      for (let k = i + 1; k < candles.length; k++) {
        if (candles[k]!.low <= midpoint) {
          mitigated = true;
          endTime = candles[k]!.time;
          break;
        }
      }

      zones.push({
        id: `fvg-bull-${c2.time}`,
        startTime: c2.time,
        endTime,
        top,
        bottom,
        midpoint,
        direction: 'BULLISH',
        mitigated,
      });
    }

    // Bearish FVG: c3.high < c1.low with strong bearish middle displacement candle
    if (c1.low - c3.high >= 0.4 && c2.close < c2.open) {
      const top = round2(c1.low);
      const bottom = round2(c3.high);
      const midpoint = round2((top + bottom) / 2);

      let mitigated = false;
      let endTime = candles[candles.length - 1]!.time;
      for (let k = i + 1; k < candles.length; k++) {
        if (candles[k]!.high >= midpoint) {
          mitigated = true;
          endTime = candles[k]!.time;
          break;
        }
      }

      zones.push({
        id: `fvg-bear-${c2.time}`,
        startTime: c2.time,
        endTime,
        top,
        bottom,
        midpoint,
        direction: 'BEARISH',
        mitigated,
      });
    }
  }

  return zones.slice(-12);
}

/**
 * Detects Bullish and Bearish Order Blocks (last opposing candle before an impulsive
 * displacement move exceeding 1.35x average candle body).
 */
export function detectOrderBlocks(candles: OHLCVCandle[], priceUnit = .01): OrderBlockZone[] {
  if (candles.length < 15) return [];

  const avgBody =
    candles.reduce((acc, c) => acc + Math.abs(c.close - c.open), 0) / candles.length;

  const blocks: OrderBlockZone[] = [];

  for (let i = 2; i < candles.length - 2; i++) {
    const prev = candles[i - 1]!;
    const impulse1 = candles[i]!;
    const impulse2 = candles[i + 1]!;

    const moveUp = impulse2.close - impulse1.open;
    const moveDown = impulse1.open - impulse2.close;

    // Bullish Order Block: bearish candle followed by strong 2-bar bullish displacement
    if (prev.close < prev.open && moveUp > avgBody * 2.1 && impulse2.close > prev.high) {
      const top = round2(prev.high);
      const bottom = round2(prev.low);
      let mitigated = false;
      let endTime = candles[candles.length - 1]!.time;

      for (let k = i + 2; k < candles.length; k++) {
        if (candles[k]!.close < bottom) {
          mitigated = true;
          endTime = candles[k]!.time;
          break;
        }
      }

      blocks.push({
        id: `ob-bull-${prev.time}`,
        startTime: prev.time,
        endTime,
        top,
        bottom,
        direction: 'BULLISH',
        mitigated,
        strength: round2(moveUp / Math.max(50 * priceUnit, avgBody)),
      });
    }

    // Bearish Order Block: bullish candle followed by strong 2-bar bearish displacement
    if (prev.close > prev.open && moveDown > avgBody * 2.1 && impulse2.close < prev.low) {
      const top = round2(prev.high);
      const bottom = round2(prev.low);
      let mitigated = false;
      let endTime = candles[candles.length - 1]!.time;

      for (let k = i + 2; k < candles.length; k++) {
        if (candles[k]!.close > top) {
          mitigated = true;
          endTime = candles[k]!.time;
          break;
        }
      }

      blocks.push({
        id: `ob-bear-${prev.time}`,
        startTime: prev.time,
        endTime,
        top,
        bottom,
        direction: 'BEARISH',
        mitigated,
        strength: round2(moveDown / Math.max(50 * priceUnit, avgBody)),
      });
    }
  }

  return blocks.slice(-10);
}

/**
 * Clusters Swing Highs and Swing Lows into Support & Resistance zones.
 */
export function detectSupportResistanceZones(
  candles: OHLCVCandle[],
  swings: SwingPoint[],
  atrValue = 3.5, priceUnit = .01
): SupportResistanceZone[] {
  if (candles.length === 0 || swings.length === 0) return [];

  const tolerance = Math.max(120 * priceUnit, atrValue * 0.45);
  const clusters: Array<{
    prices: number[];
    highTouches: number;
    lowTouches: number;
    lastTime: number;
  }> = [];

  for (const s of swings) {
    let matched = false;
    for (const cluster of clusters) {
      const mean = cluster.prices.reduce((a, b) => a + b, 0) / cluster.prices.length;
      if (Math.abs(s.price - mean) <= tolerance) {
        cluster.prices.push(s.price);
        if (s.type === 'SWING_HIGH') cluster.highTouches += 1;
        else cluster.lowTouches += 1;
        cluster.lastTime = Math.max(cluster.lastTime, s.time);
        matched = true;
        break;
      }
    }
    if (!matched) {
      clusters.push({
        prices: [s.price],
        highTouches: s.type === 'SWING_HIGH' ? 1 : 0,
        lowTouches: s.type === 'SWING_LOW' ? 1 : 0,
        lastTime: s.time,
      });
    }
  }

  const lastClose = candles[candles.length - 1]!.close;

  const zones: SupportResistanceZone[] = clusters
    .map((c, idx) => {
      const level = round2(c.prices.reduce((a, b) => a + b, 0) / c.prices.length);
      const touches = c.prices.length;
      const halfBand = round2(Math.max(60 * priceUnit, tolerance * 0.45));
      let role: 'SUPPORT' | 'RESISTANCE' | 'FLIP_ZONE' =
        level <= lastClose ? 'SUPPORT' : 'RESISTANCE';
      if (c.highTouches > 0 && c.lowTouches > 0) {
        role = level <= lastClose ? 'SUPPORT' : 'RESISTANCE';
      }
      const strength: 'STRONG' | 'MODERATE' | 'MINOR' =
        touches >= 3 ? 'STRONG' : touches === 2 ? 'MODERATE' : 'MINOR';

      return {
        id: `sr-zone-${idx}-${Math.round(level * 100)}`,
        level,
        upperBound: round2(level + halfBand),
        lowerBound: round2(level - halfBand),
        touches,
        role,
        strength,
        lastTestedTime: c.lastTime,
      };
    })
    .sort((a, b) => b.touches - a.touches || Math.abs(a.level - lastClose) - Math.abs(b.level - lastClose))
    .slice(0, 8);

  return zones.sort((a, b) => b.level - a.level);
}
