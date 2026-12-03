import { describe, expect, it } from 'vitest';
import {
  calculateXauusdLotSize,
  evaluateOrderRisk,
  normalizeXauusdSymbol,
} from '@/lib/risk/riskEngine';
import {
  computeEdgeScore,
  detectSourceDisagreement,
  evaluateTimeframeIntelligence,
  INTELLIGENCE_TIMEFRAMES,
  validateCandleSeries,
} from '@/lib/market/intelligence';
import { buildStrictSignal, StrictSignalOutputSchema } from '@/lib/signals/signalEngine';
import type { OHLCVCandle } from '@/types/market';

function makeCandles(count: number, stepSeconds: number, endSec: number, trend = 0.5): OHLCVCandle[] {
  const start = endSec - count * stepSeconds;
  const out: OHLCVCandle[] = [];
  let price = 2650;
  for (let i = 0; i < count; i++) {
    const open = price;
    const close = Number((price + trend).toFixed(2));
    const high = Number((Math.max(open, close) + 1.2).toFixed(2));
    const low = Number((Math.min(open, close) - 0.8).toFixed(2));
    out.push({
      time: start + i * stepSeconds,
      open,
      high,
      low,
      close,
      volume: 100,
      isConfirmed: true,
    });
    price = close;
  }
  return out;
}

const baseAccount = {
  accountMode: 'DEMO' as const,
  liveExecutionEnabled: false,
  balance: 10000,
  equity: 10000,
  peakEquity: 10000,
  dailyPnlUsd: 0,
  freeMargin: 9500,
  leverage: 100,
  contractSize: 100,
  volumeMin: 0.01,
  volumeMax: 50,
  volumeStep: 0.01,
};

const baseRisk = {
  riskPerTradePct: 1.0,
  maxDailyLossPct: 2.0,
  maxDrawdownPct: 5.0,
  maxOpenPositions: 2,
  maxSpreadPoints: 45,
  maxSlippagePoints: 20,
  minRiskReward: 1.5,
  killSwitchActive: false,
};

describe('Milestone 1 â€” RiskEngine (XAUUSD & DEMO-only)', () => {
  it('normalizes XAUUSD / XAU/USD and rejects other symbols', () => {
    expect(normalizeXauusdSymbol('XAUUSD')).toBe('XAUUSD');
    expect(normalizeXauusdSymbol('xau/usd')).toBe('XAUUSD');
    expect(normalizeXauusdSymbol('EURUSD')).toBeNull();
  });

  it('calculates exact MT5 XAUUSD lot size respecting contractSize and volumeStep', () => {
    const res = calculateXauusdLotSize({
      equity: 10000,
      riskPerTradePct: 1,
      entryPrice: 2650,
      stopLoss: 2640, // $10 stop -> $1000 per 1.00 lot
      contractSize: 100,
      volumeMin: 0.01,
      volumeMax: 50,
      volumeStep: 0.01,
    });
    expect(res.riskAmountUsd).toBe(100);
    expect(res.lots).toBe(0.1);
  });

  it('approves valid DEMO XAUUSD BUY order', () => {
    const res = evaluateOrderRisk({
      symbol: 'XAU/USD',
      side: 'BUY',
      entryPrice: 2650,
      stopLoss: 2640,
      takeProfit: 2670,
      spreadPoints: 25,
      openPositionsCount: 0,
      account: baseAccount,
      riskProfile: baseRisk,
    });
    expect(res.approved).toBe(true);
    expect(res.normalizedSymbol).toBe('XAUUSD');
    expect(res.lots).toBe(0.1);
    expect(res.riskReward).toBe(2);
    expect(res.rejectionReasons).toEqual([]);
  });

  it('strictly rejects LIVE accounts, kill switch, daily loss, drawdown, spread, and non-XAUUSD', () => {
    const liveRes = evaluateOrderRisk({
      symbol: 'XAUUSD',
      side: 'BUY',
      entryPrice: 2650,
      stopLoss: 2640,
      takeProfit: 2670,
      spreadPoints: 20,
      openPositionsCount: 0,
      account: { ...baseAccount, accountMode: 'LIVE', liveExecutionEnabled: true },
      riskProfile: baseRisk,
    });
    expect(liveRes.approved).toBe(false);
    expect(liveRes.lots).toBe(0);
    expect(liveRes.rejectionReasons.some((r) => r.includes('DEMO'))).toBe(true);

    const breachRes = evaluateOrderRisk({
      symbol: 'EURUSD',
      side: 'BUY',
      entryPrice: 2650,
      stopLoss: 2660, // invalid BUY SL > entry
      takeProfit: 2670,
      spreadPoints: 80,
      openPositionsCount: 2,
      botStatus: 'KILLED',
      account: { ...baseAccount, dailyPnlUsd: -250, equity: 9400 },
      riskProfile: { ...baseRisk, killSwitchActive: true },
    });
    expect(breachRes.approved).toBe(false);
    expect(breachRes.rejectionReasons.length).toBeGreaterThanOrEqual(6);
  });
});

describe('Milestone 1 â€” Market Intelligence (M1..H4) & Strict Signal Engine', () => {
  it('supports M1, M5, M15, H1, H4 and validates fresh candles', () => {
    expect(INTELLIGENCE_TIMEFRAMES).toEqual(['M1', 'M5', 'M15', 'H1', 'H4']);
    const now = 1_763_400_000;
    const m15 = makeCandles(60, 900, now);
    const report = validateCandleSeries(m15, 'M15', now);
    expect(report.valid).toBe(true);
    expect(report.isStale).toBe(false);
    expect(report.confirmedCount).toBe(60);

    const staleReport = validateCandleSeries(m15, 'M15', now + 5000);
    expect(staleReport.valid).toBe(false);
    expect(staleReport.isStale).toBe(true);
  });

  it('detects source price disagreement and computes bounded Edge Score', () => {
    expect(detectSourceDisagreement(2650, 2657, 5).disagreed).toBe(true);
    expect(detectSourceDisagreement(2650, 2651.5, 5).disagreed).toBe(false);

    const now = 1_763_400_000;
    const frames = [
      evaluateTimeframeIntelligence('M1', makeCandles(60, 60, now), now),
      evaluateTimeframeIntelligence('M5', makeCandles(60, 300, now), now),
      evaluateTimeframeIntelligence('M15', makeCandles(60, 900, now), now),
      evaluateTimeframeIntelligence('H1', makeCandles(60, 3600, now), now),
      evaluateTimeframeIntelligence('H4', makeCandles(60, 14400, now), now),
    ];
    const edge = computeEdgeScore(frames);
    expect(edge.edgeScore).toBeGreaterThanOrEqual(0);
    expect(edge.edgeScore).toBeLessThanOrEqual(100);
  });

  it('forces WAIT on stale data or source disagreement and validates strict BUY/SELL JSON', () => {
    const forcedWait = buildStrictSignal({
      decision: 'BUY',
      timeframe: 'M15',
      entry: 2650,
      stopLoss: 2640,
      takeProfit: 2670,
      confidence: 80,
      edgeScore: 75,
      strategy: 'EMA Trend',
      reasons: ['EMA aligned'],
      timestamp: 1_763_400_000,
      dataSource: 'Twelve Data',
      isStaleOrInvalid: true,
    });
    expect(forcedWait.decision).toBe('WAIT');
    expect(forcedWait.entry).toBeNull();
    expect(forcedWait.stop_loss).toBeNull();
    expect(forcedWait.take_profit).toBeNull();

    const validBuy = buildStrictSignal({
      decision: 'BUY',
      timeframe: 'M15',
      entry: 2650,
      stopLoss: 2640,
      takeProfit: 2670,
      confidence: 82,
      edgeScore: 78,
      strategy: 'EMA Trend',
      reasons: ['EMA 9 > 21 > 50', 'RSI bullish'],
      timestamp: 1_763_400_000,
      dataSource: 'Twelve Data',
    });
    expect(StrictSignalOutputSchema.parse(validBuy).decision).toBe('BUY');
  });
});
