// @vitest-environment node
// Live network check (run manually): RUN_NET=1 npx vitest run src/tests/binance-live.net.test.ts
import {describe,it,expect} from 'vitest';
import {getBinanceDataset,subscribeBinanceStream,latestBinanceBook} from '@/lib/market/binanceLive';

describe.runIf(process.env.RUN_NET==='1')('Binance XAUUSDT live feed',()=>{
 it('returns candles and a quote',async()=>{
  const d=await getBinanceDataset({timeframe:'M1',limit:100});
  console.log('REST',d.providerName,d.liveState,d.quote.price,d.candles.length,'bars');
  expect(d.candles.length).toBe(100);
  expect(d.quote.price).toBeGreaterThan(1000);
 },20000);
 it('streams ticks within seconds',async()=>{
  const ticks:number[]=[];const t0=Date.now();
  await new Promise<void>(resolve=>{
   const off=subscribeBinanceStream(tick=>{if(tick)ticks.push(tick.price);if(ticks.length>=10){off();resolve();}});
   setTimeout(()=>{off();resolve();},15000);
  });
  console.log('STREAM',ticks.length,'ticks in',Date.now()-t0,'ms; book',latestBinanceBook());
  expect(ticks.length).toBeGreaterThanOrEqual(5);
 },20000);
});
