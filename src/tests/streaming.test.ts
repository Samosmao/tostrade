import {describe,it,expect} from 'vitest';
import {applyProviderTick,mergeStreamSnapshot} from '@/lib/market/streamCandles';
import {parseTwelveKeys} from '@/lib/market/providerKeys';
import type {MarketDatasetResponse} from '@/types/market';
const time=1800000000;
function data():MarketDatasetResponse{return {symbol:'EUR/USD',timeframe:'M1',candles:[{time,open:1.1,high:1.12,low:1.09,close:1.11,isConfirmed:false}],provider:'twelvedata',providerName:'Twelve Data',isDemo:false,isStale:false,fetchedAt:time*1000,providerHealth:[],liveState:'MARKET_OPEN',marketStatus:{isOpen:true,sessionName:'MARKET_OPEN',nextEventLabel:'',serverTimeUtc:''},quote:{symbol:'EUR/USD',price:1.11,open:1.1,high:1.12,low:1.09,previousClose:1.1,change:.01,changePercent:1,timestamp:time,provider:'twelvedata',providerName:'Twelve Data',isDemo:false,isDelayed:false,freshnessStatus:'FRESH'}};}
describe('Provider streaming',()=>{
 it('updates actual forming OHLC immediately and keeps old history untouched',()=>{
  const a=data();const b=applyProviderTick(a,{symbol:a.symbol,price:1.13,timestamp:time+3},time+4);
  expect(b.candles[0]).toEqual({...a.candles[0],high:1.13,close:1.13});expect(a.candles[0]?.close).toBe(1.11);expect(b.quote.timestamp).toBe(time+3);
 });
 it('accepts changed prices sharing provider timestamps and ignores exact duplicates or older events',()=>{
  const a=applyProviderTick(data(),{symbol:'EUR/USD',price:1.13,timestamp:time+3},time+4);
  expect(applyProviderTick(a,{symbol:'EUR/USD',price:1.13,timestamp:time+3},time+4)).toBe(a);
  expect(applyProviderTick(a,{symbol:'EUR/USD',price:1.14,timestamp:time+3},time+4).quote.price).toBe(1.14);
  expect(applyProviderTick(a,{symbol:'EUR/USD',price:1.2,timestamp:time+2},time+4)).toBe(a);
 });
 it('creates only tick-bearing buckets, never fills a gap or confirms incomplete streamed bars',()=>{
  const b=applyProviderTick(data(),{symbol:'EUR/USD',price:1.14,timestamp:time+180},time+180);
  expect(b.candles.map(c=>c.time)).toEqual([time,time+180]);expect(b.candles.every(c=>!c.isConfirmed)).toBe(true);
 });
 it('blocks closed, stale, future, wrong-symbol and invalid ticks',()=>{
  const a=data();const tick={symbol:a.symbol,price:1.14,timestamp:time};
  const closed={...a,liveState:'MARKET_CLOSED' as const};expect(applyProviderTick(closed,tick,time)).toBe(closed);
  expect(applyProviderTick(a,tick,time+181)).toBe(a);
  expect(applyProviderTick(a,{...tick,timestamp:time+10},time)).toBe(a);
  expect(applyProviderTick(a,{...tick,symbol:'XAU/USD'},time)).toBe(a);
  expect(applyProviderTick(a,{...tick,price:NaN},time)).toBe(a);
 });
 it('retains streamed high/low across REST refresh but accepts REST confirmation',()=>{
  const live=applyProviderTick(data(),{symbol:'EUR/USD',price:1.15,timestamp:time+2},time+3);
  const next=applyProviderTick(live,{symbol:'EUR/USD',price:1.13,timestamp:time+3},time+4);
  expect(mergeStreamSnapshot(data(),next,time+4).candles[0]?.high).toBe(1.15);
  const confirmed=data();confirmed.candles[0]!.isConfirmed=true;
  expect(mergeStreamSnapshot(confirmed,next,time+65).candles[0]).toEqual(confirmed.candles[0]);
 });
});
describe('Comma-separated secret input',()=>{
 it('preserves legacy keys and trims/deduplicates lists',()=>{expect(parseTwelveKeys('test_key_1')).toEqual(['test_key_1']);expect(parseTwelveKeys('test_key_1, test_key_2,test_key_1')).toEqual(['test_key_1','test_key_2']);});
 it('rejects empty/invalid/oversized lists without reflecting secrets',()=>{for(const raw of ['test_key_1,','test_key_1,,test_key_2','secret key',Array(11).fill('test_key_1').join(',')]){expect(()=>parseTwelveKeys(raw)).toThrow();try{parseTwelveKeys(raw);}catch(e){expect(String(e)).not.toContain(raw);}}});
});
