import type { OHLCVCandle } from '@/types/market';
import { computeConfluence, defaultConfluence } from './confluence';
/** Research simulation: next-bar open entry, one position at a time, stop first when both levels touch, costs in price units per round trip. */
export function backtestConfluence(bars: OHLCVCandle[], seconds: number, settings=defaultConfluence, roundTripCost=.5) {
  if (!Number.isFinite(roundTripCost) || roundTripCost < 0) throw new Error('Nonnegative transaction cost required');
  const points=computeConfluence(bars,seconds,Number.MAX_SAFE_INTEGER,settings);
  const trades: {entryTime:number;exitTime:number;net:number}[]=[];
  let position: {side:number;entry:number;stop:number;target:number;time:number}|null=null;
  for(let i=1;i<bars.length;i++){
    const bar=bars[i]!;const signal=points[i-1];
    if(!position && signal && signal.action!=='WAIT'){
      const side=signal.action==='BUY'?1:-1;const risk=signal.atr*settings.stopAtr;
      position={side,entry:bar.open,stop:bar.open-side*risk,target:bar.open+side*risk*settings.targetR,time:bar.time};
    }
    if(!position)continue;
    const stop=position.side>0?bar.low<=position.stop:bar.high>=position.stop;
    const target=position.side>0?bar.high>=position.target:bar.low<=position.target;
    if(stop||target){
      const exit=stop?(position.side>0?Math.min(bar.open,position.stop):Math.max(bar.open,position.stop)):position.target;
      trades.push({entryTime:position.time,exitTime:bar.time+seconds,net:position.side*(exit-position.entry)-roundTripCost});position=null;
    }
  }
  return {trades,openPosition:position,roundTripCost,assumptions:'Next-bar open; stop-first ambiguous candles; gap stops; fixed round-trip spread, commission and slippage allowance. No performance claim. Unclosed trades excluded.'};
}
