import type { ConfluencePoint } from '@/lib/indicators/confluence';
import type { OHLCVCandle } from '@/types/market';
import type { Coordinates } from './CoordinateSystem';
export interface SignalLabel { x:number; y:number; width:number; height:number; point:ConfluencePoint }
export function layoutSignalLabels(points:ConfluencePoint[], bars:OHLCVCandle[], c:Coordinates):SignalLabel[] {
  const candles=new Map(bars.map(bar=>[bar.time,bar]));
  const labels:SignalLabel[]=[];
  for(const point of points){
    const bar=candles.get(point.time);
    if(!bar || point.action==='WAIT' || point.entry===null)continue;
    const width=62,height=26,x=c.timeToX(point.time)-width/2;
    const y=point.action==='BUY'?c.price.y(bar.low)+8:c.price.y(bar.high)-height-8;
    if(x<0 || x+width>c.right || y<0 || y+height>c.bottom)continue;
    if(labels.some(label=>x<label.x+label.width+4 && x+width+4>label.x && y<label.y+label.height+4 && y+height+4>label.y))continue;
    labels.push({x,y,width,height,point});
  }
  return labels;
}
export function hitSignalLabel(labels:SignalLabel[],x:number,y:number){return labels.find(label=>x>=label.x && x<=label.x+label.width && y>=label.y && y<=label.y+label.height);}
export function paintSignalLabels(ctx:CanvasRenderingContext2D,labels:SignalLabel[],dark:boolean){
 ctx.save();ctx.font='bold 11px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';ctx.setLineDash([]);
 for(const label of labels){
  const buy=label.point.action==='BUY';ctx.fillStyle=buy?(dark?'#166534':'#15803d'):(dark?'#991b1b':'#b91c1c');
  ctx.beginPath();ctx.roundRect(label.x,label.y,label.width,label.height,6);ctx.fill();
  ctx.strokeStyle=buy?'#86efac':'#fca5a5';ctx.lineWidth=1;ctx.stroke();ctx.fillStyle='#fff';
  ctx.fillText(buy?'↑ BUY':'↓ SELL',label.x+label.width/2,label.y+label.height/2);
 }ctx.restore();
}
/** Advance persisted watermark even for WAIT, historical replay and disabled alerts. */
export function advanceSignalWatermark(previous:number|undefined,latest:ConfluencePoint|undefined,now:number,maxAge:number,enabled:boolean){
 const time=latest?.closeTime??0;
 return {watermark:Math.max(previous??0,time),notify:Boolean(enabled && previous!==undefined && time>previous && latest?.action!=='WAIT' && time<=now && now-time<=maxAge)};
}
