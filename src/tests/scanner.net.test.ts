import { describe, expect, it } from 'vitest';
import { BINANCE_PROVIDER_NAME, getBinanceDataset } from '@/lib/market/binanceLive';
import { evaluateTechnicalSignal } from '@/lib/signals/generator';
import { BUILTIN_STRATEGY_PRESETS } from '@/lib/strategies/presets';
import { TIMEFRAME_METADATA, type OHLCVCandle, type Timeframe } from '@/types/market';
import type { StrategyConfig } from '@/types/strategy';

// Live check of the scanner's inputs: every strategy must evaluate on every scan timeframe without throwing.
describe.runIf(process.env.RUN_NET === '1')('signal desk inputs (live)', () => {
  it('evaluates all strategies on all scan timeframes', async () => {
    const now = Math.floor(Date.now() / 1000);
    const frames = new Map<Timeframe, OHLCVCandle[]>();
    for (const tf of ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'] as Timeframe[]) {
      const data = await getBinanceDataset({ timeframe: tf, limit: tf === 'M1' ? 1000 : 250 });
      frames.set(tf, data.candles.filter((b) => b.isConfirmed && b.time + TIMEFRAME_METADATA[tf].seconds <= now));
    }
    console.log('M1 bars', frames.get('M1')!.length);
    const strategies = (Object.values(BUILTIN_STRATEGY_PRESETS) as StrategyConfig[]).filter((s) => s.id !== 'preset-custom-default');
    expect(strategies.length).toBeGreaterThan(3);
    for (const tf of ['M5', 'M15', 'H1', 'H4'] as Timeframe[]) {
      const out = strategies.map((strategy) => {
        const s = evaluateTechnicalSignal({ symbol: 'XAU/USD', candles: frames.get(tf)!, htfCandles: frames.get(strategy.trendConfirmationTimeframe) ?? [], strategy, timeframe: tf,
          provider: 'binance', providerName: BINANCE_PROVIDER_NAME, isDemo: false, isStale: false });
        return `${strategy.id.replace('preset-', '')}=${s.direction}/${s.confidenceCategory.split('_')[0]}/${Math.round(s.confidenceHeuristicScore)}${s.direction !== 'NO_TRADE' ? ` e${s.entry} sl${s.stopLoss} tp1 ${s.tp1} tp2 ${s.tp2} valid${strategy.validityDurationMinutes}` : ''}`;
      });
      console.log(tf, out.join(' | '));
    }
  }, 60_000);
});
