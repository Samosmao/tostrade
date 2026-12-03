import {applyProviderTick,mergeStreamSnapshot,type ProviderTick} from './streamCandles';
import {resolveProviderCredential} from '@/lib/security/secretVault';
import {TIMEFRAME_METADATA,type Timeframe,type MarketDatasetResponse,type OHLCVCandle,OHLCVCandleSchema} from '@/types/market';
import {parseUtcTimestampSeconds} from './providers/base';
import {classifyLiveState,reconcileProviderBars,type LiveState} from './liveState';
import {z} from 'zod';
const quoteSchema=z.object({symbol:z.string(),is_market_open:z.boolean().optional(),timestamp:z.number().optional(),last_quote_at:z.number().optional(),close:z.string(),open:z.string().optional(),high:z.string().optional(),low:z.string().optional(),previous_close:z.string().optional(),change:z.string().optional(),percent_change:z.string().optional(),bid:z.string().optional(),ask:z.string().optional()});
const seriesSchema=z.object({meta:z.object({symbol:z.string()}),values:z.array(z.object({datetime:z.string(),open:z.string(),high:z.string(),low:z.string(),close:z.string(),volume:z.string().optional()})).min(1)});
export const MarketSymbolSchema=z.string().regex(/^[A-Z]{3}\/[A-Z]{3}$/).default('XAU/USD');
const shared=globalThis as typeof globalThis & {goldvisionTwelve?:{cache:Map<string,{value:unknown;expires:number}>;pending:Map<string,Promise<unknown>>;datasets:Map<string,MarketDatasetResponse>;requests:number[];blockedUntil:number}};
const state=shared.goldvisionTwelve??={cache:new Map(),pending:new Map(),datasets:new Map(),requests:[],blockedUntil:0};
export class FeedError extends Error {constructor(public status:LiveState){super(status);}}
async function request(endpoint:string,parameters:Record<string,string>,ttl:number):Promise<unknown>{
 const cacheKey=endpoint+JSON.stringify(parameters);const cached=state.cache.get(cacheKey);
 if(cached && cached.expires>Date.now())return cached.value;
 const existing=state.pending.get(cacheKey);if(existing)return existing;
 const promise=(async()=>{
  const credential=await resolveProviderCredential('TWELVE_DATA');
  if(!credential.enabled || !credential.apiKey)throw new FeedError('DISCONNECTED');
  const now=Date.now();state.requests=state.requests.filter(time=>now-time<60000);
  if(state.blockedUntil>now || state.requests.length>=7)throw new FeedError('RATE_LIMITED');
  state.requests.push(now);
  const url=new URL('https://api.twelvedata.com/'+endpoint);
  for(const [key,value] of Object.entries(parameters))url.searchParams.set(key,value);
  url.searchParams.set('apikey',credential.apiKey);
  let response:Response;
  try{response=await fetch(url,{signal:AbortSignal.timeout(10000),cache:'no-store'});}catch{throw new FeedError('DISCONNECTED');}
  const data=await response.json();
  if(response.status===429 || data.code===429){state.blockedUntil=Date.now()+Math.max(60000,Number(response.headers.get('retry-after')||60)*1000);throw new FeedError('RATE_LIMITED');}
  if(!response.ok || data.status==='error')throw new FeedError('DISCONNECTED');
  if(state.cache.size>100)state.cache.clear();
  state.cache.set(cacheKey,{value:data,expires:Date.now()+ttl});return data;
 })();state.pending.set(cacheKey,promise);try{return await promise;}finally{state.pending.delete(cacheKey);}
}
export async function getTwelveDataDataset(options:{timeframe:Timeframe;symbol?:string;limit?:number}):Promise<MarketDatasetResponse>{
 const symbol=MarketSymbolSchema.parse(options.symbol);const {timeframe}=options;const key=symbol+':'+timeframe;
 const previous=state.datasets.get(key);const seconds=TIMEFRAME_METADATA[timeframe].seconds;const now=Math.floor(Date.now()/1000);
 try{
  const quote=quoteSchema.parse(await request('quote',{symbol,timezone:'UTC'},60000));
  if(quote.symbol!==symbol)throw new FeedError('DISCONNECTED');
  const quoteTime=quote.last_quote_at??quote.timestamp??NaN;
  const status=classifyLiveState(quote.is_market_open,quoteTime,now);
  const seriesParameters={symbol,interval:TIMEFRAME_METADATA[timeframe].twelveDataInterval,outputsize:'500',timezone:'UTC'};
  if(previous?.liveState==='MARKET_CLOSED' && status==='MARKET_OPEN')state.cache.delete('time_series'+JSON.stringify(seriesParameters));
  const data=seriesSchema.parse(await request('time_series',seriesParameters,status==='MARKET_CLOSED'?300000:60000));
  if(data.meta.symbol!==symbol)throw new FeedError('DISCONNECTED');
  const unique=new Map<number,OHLCVCandle>();
  for(const row of data.values){const time=parseUtcTimestampSeconds(row.datetime);const parsed=OHLCVCandleSchema.safeParse({time,open:Number(row.open),high:Number(row.high),low:Number(row.low),close:Number(row.close),volume:row.volume===undefined?undefined:Number(row.volume),isConfirmed:time+seconds<=now});if(parsed.success && time<=now)unique.set(time,parsed.data);}
  let candles=reconcileProviderBars(previous?.candles??[],[...unique.values()].sort((a,b)=>a.time-b.time),status==='MARKET_CLOSED');
  if(status==='MARKET_CLOSED' && previous?.liveState==='MARKET_CLOSED')candles=previous.candles;
  if(!candles.length)throw new FeedError('STALE_DATA');
  const bar=candles.at(-1)!;const first=candles[0]!;
  const effective=status==='MARKET_OPEN' && now-(bar.time+seconds)>TIMEFRAME_METADATA[timeframe].staleThresholdSeconds?'STALE_DATA':status;
  const dataset:MarketDatasetResponse={symbol,timeframe,candles,provider:'twelvedata',providerName:'Twelve Data',isDemo:false,isStale:effective!=='MARKET_OPEN',fetchedAt:Date.now(),providerHealth:[],liveState:effective,digits:Math.min(8,Math.max(2,...data.values.flatMap(row=>[row.open,row.high,row.low,row.close].map(value=>value.split('.')[1]?.length??0)))),quoteType:'PROVIDER_OHLC_CLOSE',
   marketStatus:{isOpen:effective==='MARKET_OPEN',sessionName:effective,nextEventLabel:effective==='MARKET_CLOSED'?'Waiting for Twelve Data market reopen':'Twelve Data session status',serverTimeUtc:new Date().toISOString(),reason:'Market status from Twelve Data quote; no broker execution'},
   quote:{symbol,price:bar.close,open:Number(quote.open ?? bar.open),high:Number(quote.high ?? bar.high),low:Number(quote.low ?? bar.low),previousClose:Number(quote.previous_close ?? first.open),change:bar.close-Number(quote.previous_close ?? first.open),changePercent:(bar.close-Number(quote.previous_close ?? first.open))/Number(quote.previous_close ?? first.open)*100,timestamp:bar.time,provider:'twelvedata',providerName:'Twelve Data',isDemo:false,isDelayed:effective!=='MARKET_OPEN',freshnessStatus:effective==='MARKET_CLOSED'?'MARKET_CLOSED':effective==='MARKET_OPEN'?'FRESH':'STALE'}};
  if(effective==='MARKET_OPEN' && quote.bid && quote.ask && Number(quote.bid)>0 && Number(quote.ask)>=Number(quote.bid)){dataset.quote.bid=Number(quote.bid);dataset.quote.ask=Number(quote.ask);}
  const current=state.datasets.get(key);
  const merged=mergeStreamSnapshot(dataset,current,now);
  state.datasets.set(key,merged);return {...merged,candles:merged.candles.slice(-(options.limit??250))};
 }catch(error){
  const status=error instanceof FeedError?error.status:'DISCONNECTED';
  if(!previous)throw new FeedError(status);
  return {...previous,isStale:true,liveState:status,marketStatus:{...previous.marketStatus,isOpen:false,sessionName:status,nextEventLabel:'Awaiting provider recovery'},quote:{...previous.quote,isDelayed:true,freshnessStatus:'STALE'},candles:previous.candles.slice(-(options.limit??250))};
 }
}

export function receiveTwelveTick(tick:ProviderTick){for(const [key,data] of state.datasets){if(data.symbol===tick.symbol)state.datasets.set(key,applyProviderTick(data,tick));}}
export function cachedTwelveDataset(symbol:string,timeframe:Timeframe){return state.datasets.get(symbol+':'+timeframe);}
