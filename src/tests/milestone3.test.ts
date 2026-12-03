import { describe, expect, it } from 'vitest';
import { runHistoricalBacktest } from '@/lib/backtest/backtestEngine';
import { generateStrategyFromPrompt } from '@/lib/ai/strategyGenerator';
import type { OHLCVCandle } from '@/types/market';

function makeTrendingCandles(count: number): OHLCVCandle[] {
  const start = 1_763_000_000;
  const out: OHLCVCandle[] = [];
  let p = 2600;
  for (let i = 0; i < count; i++) {
    const step = i % 15 < 10 ? 1.2 : -0.6;
    const open = p;
    const close = Number((p + step).toFixed(2));
    const high = Number((Math.max(open, close) + 1.5).toFixed(2));
    const low = Number((Math.min(open, close) - 1.0).toFixed(2));
    out.push({
      time: start + i * 900,
      open,
      high,
      low,
      close,
      volume: 150,
      isConfirmed: true,
    });
    p = close;
  }
  return out;
}

describe('Milestone 3 â€” Historical Backtester & Strategy Generator', () => {
  it('runs deterministic candle-by-candle backtest on XAUUSD', () => {
    const candles = makeTrendingCandles(180);
    const summary = runHistoricalBacktest({
      candles,
      timeframe: 'M15',
      initialBalance: 10000,
      riskPerTradePct: 1.0,
      minimumRules: 3,
    });
    expect(summary.symbol).toBe('XAUUSD');
    expect(summary.timeframe).toBe('M15');
    expect(summary.finalBalance).toBeGreaterThan(0);
    expect(summary.maxDrawdownPct).toBeGreaterThanOrEqual(0);
    expect(summary.winRate).toBeGreaterThanOrEqual(0);
    expect(summary.winRate).toBeLessThanOrEqual(100);
  });

  it('generates a validated XAUUSD StrategyConfig fallback when Groq is not configured', async () => {
    const res = await generateStrategyFromPrompt({
      prompt: 'Trade XAUUSD M15 EMA trend pullbacks with 1.8 RR',
      preferredTimeframe: 'M15',
    });
    expect(res.strategy.activeTimeframe).toBe('M15');
    expect(res.strategy.minRiskReward).toBeGreaterThanOrEqual(1);
    expect(typeof res.explanation).toBe('string');
  });
});
