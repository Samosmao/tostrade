import type {OHLCVCandle} from '@/types/market';
export type LiveState='MARKET_OPEN'|'MARKET_CLOSED'|'STALE_DATA'|'RATE_LIMITED'|'DISCONNECTED';
export function classifyLiveState(open:unknown,quoteTime:number,now:number,error?:LiveState):LiveState{
 if(error)return error;
 if(open===false)return 'MARKET_CLOSED';
 if(open!==true || !Number.isFinite(quoteTime) || quoteTime>now+60 || now-quoteTime>180)return 'STALE_DATA';
 return 'MARKET_OPEN';
}
/** Provider-native bars only. No timer-generated rows or inferred price changes. */
export function reconcileProviderBars(previous:OHLCVCandle[],incoming:OHLCVCandle[],closed:boolean){
 const prior=new Map(previous.map(bar=>[bar.time,bar]));
 return incoming.filter(bar=>!closed || bar.isConfirmed).map(bar=>{
  const old=prior.get(bar.time);
  return old?.isConfirmed ? old : bar;
 });
}
