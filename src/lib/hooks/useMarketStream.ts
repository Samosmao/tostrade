'use client';
import {useEffect} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {applyProviderTick,type ProviderTick} from '@/lib/market/streamCandles';
import {computeAllIndicators} from '@/lib/indicators/engine';
import type {MarketCandlesApiResponse} from './useMarketData';
import type {MarketDatasetResponse,Timeframe} from '@/types/market';
const streams=new Map<string,{source:EventSource;users:number}>();
/** Top bar and chart share one same-origin stream; credentials never leave the server. */
export function useMarketStream(symbol:string,timeframe:Timeframe){
 const client=useQueryClient();
 useEffect(()=>{
  const key=symbol+':'+timeframe;const existing=streams.get(key);
  if(existing){existing.users++;return ()=>{if(--existing.users===0){existing.source.close();streams.delete(key);}};}
  const source=new EventSource('/api/market/stream?symbol='+encodeURIComponent(symbol)+'&timeframe='+timeframe);
  const entry={source,users:1};streams.set(key,entry);
  source.onerror=()=>client.setQueriesData<MarketCandlesApiResponse>({queryKey:['market-candles',symbol,timeframe]},previous=>previous?{...previous,deliveryStatus:'POLLING'}:previous);
  source.onmessage=event=>{try{
   const message=JSON.parse(event.data) as {tick?:ProviderTick;dataset?:MarketDatasetResponse;streamStatus?:string;bid?:number;ask?:number};
   if(!message.tick&&!message.dataset&&!message.streamStatus)return;
   client.setQueriesData<MarketCandlesApiResponse>({queryKey:['market-candles',symbol,timeframe]},previous=>{
    if(!previous)return previous;
    let next=message.dataset??(message.tick?applyProviderTick(previous,message.tick):previous);
    if(message.bid&&message.ask&&message.ask>=message.bid)next={...next,quote:{...next.quote,bid:message.bid,ask:message.ask}};
    if(next.symbol!==symbol||next.timeframe!==timeframe)return previous;
    const candles=next.candles.slice(-previous.candles.length);
    return {...next,deliveryStatus:message.streamStatus??previous.deliveryStatus,candles,indicators:computeAllIndicators(candles,{priceUnit:symbol==='XAU/USD'?.01:10**-(next.digits??5)})};
   });
  }catch{/* Keep the last verified dataset on malformed messages. */}};
  return ()=>{if(--entry.users===0){source.close();streams.delete(key);}};
 },[client,symbol,timeframe]);
}
