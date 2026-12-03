import { describe, expect, it } from 'vitest';
import { getBinanceDataset, subscribeBinanceStream, cachedBinanceDataset } from '@/lib/market/binanceLive';
import { computeConfluence } from '@/lib/indicators/confluence';
import { DEFAULT_SYMBOL, DESK_SYMBOL_IDS } from '@/lib/market/symbols';
import { evaluateTechnicalSignal } from '@/lib/signals/generator';
import { BUILTIN_STRATEGY_PRESETS } from '@/lib/strategies/presets';
import { TIMEFRAME_METADATA, type OHLCVCandle, type Timeframe } from '@/types/market';
import type { StrategyConfig } from '@/types/strategy';

// Live check that gold and bitcoin are two separate feeds end to end.
// RUN_NET=1 npx vitest run -c vitest.net.config.ts src/tests/symbols.net.test.ts
describe.runIf(process.env.RUN_NET === '1')('two desk symbols (live)', () => {
  it('serves each symbol its own candles and never mixes them', async () => {
    const gold = await getBinanceDataset({ symbol: 'XAU/USD', timeframe: 'M15', limit: 250 });
    const btc = await getBinanceDataset({ symbol: 'BTC/USD', timeframe: 'M15', limit: 250 });
    console.log('gold', gold.quote.price, gold.liveState, '| btc', btc.quote.price, btc.liveState, btc.marketStatus.sessionName);
    expect(gold.symbol).toBe('XAU/USD');
    expect(btc.symbol).toBe('BTC/USD');
    expect(btc.liveState).toBe('MARKET_OPEN');
    expect(btc.candles.length).toBe(250);
    // The two instruments trade an order of magnitude apart, so a mix-up would show here.
    expect(btc.quote.price).toBeGreaterThan(gold.quote.price * 3);
    expect(cachedBinanceDataset('M15', 'BTC/USD')?.symbol).toBe('BTC/USD');
    expect(cachedBinanceDataset('M15', 'XAU/USD')?.symbol).toBe('XAU/USD');
    await expect(getBinanceDataset({ symbol: 'EUR/USD', timeframe: 'M15' })).rejects.toThrow();
  }, 30_000);

  it('streams bitcoin ticks without touching gold candles', async () => {
    const goldBefore = cachedBinanceDataset('M15', 'XAU/USD')!.candles.at(-1)!.close;
    const ticks: number[] = [];
    const stop = subscribeBinanceStream((tick) => { if (tick) ticks.push(tick.price); }, 'BTC/USD');
    await new Promise((r) => setTimeout(r, 8000));
    stop();
    console.log('btc ticks', ticks.length, ticks.slice(-3));
    expect(ticks.length).toBeGreaterThan(2);
    expect(Math.min(...ticks)).toBeGreaterThan(goldBefore * 3);
    expect(cachedBinanceDataset('M15', 'XAU/USD')!.candles.at(-1)!.close).toBe(goldBefore);
    expect(cachedBinanceDataset('M15', 'BTC/USD')!.quote.price).toBe(ticks.at(-1));
  }, 30_000);

  it('runs all strategies on M15 for every symbol', async () => {
    const now = Math.floor(Date.now() / 1000);
    const strategies = (Object.values(BUILTIN_STRATEGY_PRESETS) as StrategyConfig[]).filter((s) => s.id !== 'preset-custom-default');
    for (const symbol of DESK_SYMBOL_IDS) {
      const frames = new Map<Timeframe, OHLCVCandle[]>();
      for (const tf of ['M5', 'M15', 'M30', 'H1', 'H4', 'D1'] as Timeframe[]) {
        const data = await getBinanceDataset({ symbol, timeframe: tf, limit: 250 });
        frames.set(tf, data.candles.filter((b) => b.isConfirmed && b.time + TIMEFRAME_METADATA[tf].seconds <= now));
      }
      const out = strategies.map((strategy) => {
        const s = evaluateTechnicalSignal({ symbol: DEFAULT_SYMBOL, candles: frames.get('M15')!, htfCandles: frames.get(strategy.trendConfirmationTimeframe) ?? [], strategy, timeframe: 'M15', provider: 'binance', providerName: 'test', isDemo: false, isStale: false });
        return `${strategy.id.replace('preset-', '')}=${s.direction}${s.direction !== 'NO_TRADE' ? `@${s.entry}` : ''}`;
      });
      const h1 = computeConfluence(frames.get('H1')!, TIMEFRAME_METADATA.H1.seconds, now).at(-1)?.action;
      console.log(symbol, 'H1', h1, '|', out.join(' '));
      expect(out.length).toBe(strategies.length);
    }
  }, 60_000);
});
