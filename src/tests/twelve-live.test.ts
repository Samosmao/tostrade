import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
import {classifyLiveState,reconcileProviderBars} from '@/lib/market/liveState';
import {coordinates} from '@/lib/chart/CoordinateSystem';
import {calculateATR} from '@/lib/indicators/math';
import {evaluateTechnicalSignal} from '@/lib/signals/generator';
import {BUILTIN_STRATEGY_PRESETS} from '@/lib/strategies/presets';
vi.mock('@/lib/security/secretVault',()=>({resolveProviderCredential:vi.fn(async()=>({enabled:true,apiKey:'local-test-only'}))}));
const now=Date.UTC(2026,10,9,12)/1000;
const bar=(time:number,close=1.11234,isConfirmed=true)=>({time,open:1.1123,high:1.113,low:1.112,close,isConfirmed});
const rows=(offset=0)=>Array.from({length:40},(_,i)=>({datetime:new Date((now-(39-i)*60+offset)*1000).toISOString().slice(0,19).replace('T',' '),open:'1.11230',high:'1.11300',low:'1.11200',close:'1.11234'})).reverse();
let open:boolean|undefined=true;
let quoteTime=now;
let mode='ok';
let offset=0;
let fetcher:ReturnType<typeof vi.fn>;
beforeEach(()=>{
 vi.resetModules();vi.useFakeTimers();vi.setSystemTime(now*1000);
 delete (globalThis as typeof globalThis & {goldvisionTwelve?:unknown}).goldvisionTwelve;
 open=true;quoteTime=now;mode='ok';offset=0;
 fetcher=vi.fn(async(input:URL)=>{
  if(mode==='disconnected')throw new Error('network');
  if(mode==='limited')return new Response(JSON.stringify({code:429}),{status:429});
  const symbol=input.searchParams.get('symbol');
  return new Response(JSON.stringify(input.pathname==='/quote'?{symbol,is_market_open:open,last_quote_at:quoteTime,close:'1.11234'}:{meta:{symbol},values:rows(offset)}),{status:200});
 });vi.stubGlobal('fetch',fetcher);
});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
describe('Twelve Data authoritative feed',()=>{
 it('distinguishes open, closed, unknown, stale and transport failure',()=>{
  expect(classifyLiveState(true,now,now)).toBe('MARKET_OPEN');
  expect(classifyLiveState(false,now-86400,now)).toBe('MARKET_CLOSED');
  expect(classifyLiveState(undefined,now,now)).toBe('STALE_DATA');
  expect(classifyLiveState(true,now-181,now)).toBe('STALE_DATA');
  expect(classifyLiveState(false,now,now,'DISCONNECTED')).toBe('DISCONNECTED');
 });
 it('deduplicates requests, retains real precision and never invents bid/ask',async()=>{
  const {getTwelveDataDataset}=await import('@/lib/market/twelveDataLive');
  const [a,b]=await Promise.all([getTwelveDataDataset({symbol:'EUR/USD',timeframe:'M1'}),getTwelveDataDataset({symbol:'EUR/USD',timeframe:'M1'})]);
  expect(fetcher).toHaveBeenCalledTimes(2);expect(a).toEqual(b);
  expect(a.quote.price).toBe(1.11234);expect(a.quote.bid).toBeUndefined();expect(a.isDemo).toBe(false);
  expect(a.candles.at(-1)?.isConfirmed).toBe(false);
 });
 it('freezes closed candles then recovers genuine bars on reopen',async()=>{
  const {getTwelveDataDataset}=await import('@/lib/market/twelveDataLive');
  open=false;const a=await getTwelveDataDataset({symbol:'EUR/USD',timeframe:'M1'});
  expect(a.liveState).toBe('MARKET_CLOSED');expect(a.candles.at(-1)?.time).toBe(now-60);
  vi.setSystemTime((now+61)*1000);offset=60;
  const closed=await getTwelveDataDataset({symbol:'EUR/USD',timeframe:'M1'});expect(closed.candles).toEqual(a.candles);
  vi.setSystemTime((now+122)*1000);open=true;quoteTime=now+122;offset=120;
  const reopened=await getTwelveDataDataset({symbol:'EUR/USD',timeframe:'M1'});
  expect(reopened.liveState).toBe('MARKET_OPEN');expect(reopened.candles.at(-1)?.time).toBe(now+120);
  expect(reopened.candles.some(b=>b.time===now+30)).toBe(false);
 });
 it('keeps real cached history on disconnect and rate limit without claiming closure',async()=>{
  const {getTwelveDataDataset}=await import('@/lib/market/twelveDataLive');
  const a=await getTwelveDataDataset({symbol:'EUR/USD',timeframe:'M1'});
  vi.setSystemTime((now+61)*1000);mode='disconnected';
  const disconnected=await getTwelveDataDataset({symbol:'EUR/USD',timeframe:'M1'});
  expect(disconnected.liveState).toBe('DISCONNECTED');expect(disconnected.candles).toEqual(a.candles);expect(disconnected.isStale).toBe(true);
  mode='limited';const limited=await getTwelveDataDataset({symbol:'EUR/USD',timeframe:'M1'});
  expect(limited.liveState).toBe('RATE_LIMITED');expect(limited.candles).toEqual(a.candles);
  const count=fetcher.mock.calls.length;await getTwelveDataDataset({symbol:'EUR/USD',timeframe:'M1'});expect(fetcher).toHaveBeenCalledTimes(count);
 });
 it('blocks stale quotes and fails closed with no cached data',async()=>{
  const {getTwelveDataDataset}=await import('@/lib/market/twelveDataLive');quoteTime=now-600;
  expect((await getTwelveDataDataset({symbol:'EUR/USD',timeframe:'M1'})).liveState).toBe('STALE_DATA');
  mode='disconnected';await expect(getTwelveDataDataset({symbol:'GBP/USD',timeframe:'M1'})).rejects.toThrow('DISCONNECTED');
 });
 it('preserves confirmed history while updating forming OHLC without gap filling',()=>{
  const old=[bar(now-180),bar(now-60,1.11234,false)];
  const result=reconcileProviderBars(old,[bar(now-180,1.1128),bar(now-60,1.1128),bar(now+60,1.1127,false)],false);
  expect(result[0]).toEqual(old[0]);expect(result[1]?.close).toBe(1.1128);
  expect(result.map(b=>b.time)).toEqual([now-180,now-60,now+60]);
 });
 it('preserves Forex indicator and Canvas precision',()=>{
  const bars=Array.from({length:40},(_,i)=>bar(now-i*60));
  expect(calculateATR(bars,14).at(-1)?.value).toBeCloseTo(.001,8);
  const c=coordinates(bars,60,{start:0,span:40},800,400,[],5);
  expect(c.price.value(c.price.y(1.11234))).toBeCloseTo(1.11234,8);expect(c.digits).toBe(5);
 });
 it('blocks new signals on stale confirmed candles even when a forming candle arrives',()=>{
  const candles=Array.from({length:100},(_,i)=>bar(now-86400+i*60));
  candles.push(bar(now,1.1128,false));
  for(const symbol of ['EUR/USD','XAU/USD']){
   const signal=evaluateTechnicalSignal({symbol,candles,strategy:BUILTIN_STRATEGY_PRESETS[0]!,timeframe:'M1',provider:'twelvedata',providerName:'Twelve Data',isDemo:false,isStale:false});
   expect(signal.symbol).toBe(symbol);expect(signal.direction).toBe('NO_TRADE');expect(signal.entry).toBeNull();
  }
 });
});
