import {TIMEFRAME_METADATA,type MarketDatasetResponse} from '@/types/market';
export interface ProviderTick {symbol:string;timestamp:number;price:number}
export function mergeStreamSnapshot(base:MarketDatasetResponse,previous:MarketDatasetResponse|undefined,now:number){
 if(!previous || previous.quoteType!=='PROVIDER_STREAM' || base.liveState!=='MARKET_OPEN')return base;
 const live=new Map(previous.candles.filter(b=>!b.isConfirmed).map(b=>[b.time,b]));
 const candles=base.candles.map(bar=>{const old=live.get(bar.time);live.delete(bar.time);return old&&!bar.isConfirmed?{...bar,high:Math.max(bar.high,old.high),low:Math.min(bar.low,old.low),close:old.close}:bar;});
 const last=candles.at(-1)?.time??0;
 candles.push(...[...live.values()].filter(b=>b.time>last).sort((a,b)=>a.time-b.time));
 return applyProviderTick({...base,candles}, {symbol:base.symbol,timestamp:previous.quote.timestamp,price:previous.quote.price},now);
}
/** Only received provider events can change prices. Streaming bars await REST confirmation. */
export function applyProviderTick(data:MarketDatasetResponse,tick:ProviderTick,now=Math.floor(Date.now()/1000)):MarketDatasetResponse{
 if(tick.symbol!==data.symbol || data.liveState==='MARKET_CLOSED' || data.liveState==='RATE_LIMITED' || !Number.isFinite(tick.price) || tick.price<=0 || !Number.isInteger(tick.timestamp) || tick.timestamp>now+5 || now-tick.timestamp>180)return data;
 if(data.quoteType==='PROVIDER_STREAM' && (tick.timestamp<data.quote.timestamp || tick.timestamp===data.quote.timestamp && tick.price===data.quote.price))return data;
 const seconds=TIMEFRAME_METADATA[data.timeframe].seconds;
 const last=data.candles.at(-1);if(!last || tick.timestamp<last.time)return data;
 // Daily and weekly boundaries remain provider-native; never assume an exchange timezone.
 let time=last.time;
 if(tick.timestamp>=last.time+seconds){
  if(data.timeframe==='D1'||data.timeframe==='W1')return data;
  time=Math.floor(tick.timestamp/seconds)*seconds;
 }
 const candles=data.candles.slice();
 if(time===last.time){
  if(last.isConfirmed)return data;
  candles[candles.length-1]={...last,high:Math.max(last.high,tick.price),low:Math.min(last.low,tick.price),close:tick.price};
 }else candles.push({time,open:tick.price,high:tick.price,low:tick.price,close:tick.price,isConfirmed:false});
 const change=tick.price-data.quote.previousClose;
 return {...data,candles:candles.slice(-500),quoteType:'PROVIDER_STREAM',liveState:'MARKET_OPEN',isStale:false,
  marketStatus:{...data.marketStatus,isOpen:true,sessionName:'MARKET_OPEN'},
  quote:{...data.quote,price:tick.price,timestamp:tick.timestamp,change,changePercent:change/data.quote.previousClose*100,isDelayed:false,freshnessStatus:'FRESH'}};
}
