import {describe,it,expect,vi} from 'vitest';
import {computeConfluence,defaultConfluence} from '@/lib/indicators/confluence';
import {coordinates} from '@/lib/chart/CoordinateSystem';
import {layoutSignalLabels,hitSignalLabel,paintSignalLabels,advanceSignalWatermark} from '@/lib/chart/SignalLabels';
const start=Date.UTC(2026,0,1)/1000;
const bars=Array.from({length:100},(_,i)=>({time:start+i*300,open:2000+i,high:2002+i,low:1999+i,close:2001+i,isConfirmed:true}));
const points=computeConfluence(bars,300,Infinity,{...defaultConfluence,minimumRules:1});
describe('Canvas signal labels',()=>{
 it('keeps labels nonoverlapping at mobile and desktop widths',()=>{for(const width of [390,1440]){const c=coordinates(bars,300,{start:0,span:110},width,600);const labels=layoutSignalLabels(points,bars,c);expect(labels.length).toBeGreaterThan(0);for(const a of labels){expect(a.y).toBeGreaterThan(c.price.y(bars.find(b=>b.time===a.point.time)!.low));expect(hitSignalLabel(labels,a.x+10,a.y+10)).toBe(a);for(const b of labels.filter(b=>b!==a))expect(a.x<b.x+b.width&&a.x+a.width>b.x&&a.y<b.y+b.height&&a.y+a.height>b.y).toBe(false);}}});
 it('paints rounded BUY labels directly on Canvas',()=>{const labels=layoutSignalLabels(points,bars,coordinates(bars,300,{start:0,span:110},1440,600));const ctx={save:vi.fn(),restore:vi.fn(),setLineDash:vi.fn(),beginPath:vi.fn(),roundRect:vi.fn(),fill:vi.fn(),stroke:vi.fn(),fillText:vi.fn()};paintSignalLabels(ctx as unknown as CanvasRenderingContext2D,labels,true);expect(ctx.roundRect).toHaveBeenCalled();expect(ctx.fillText.mock.calls.every(call=>call[0].includes('BUY'))).toBe(true);});
 it('suppresses initial history, refresh, replay, disabled and stale notifications',()=>{const point=points.at(-1)!;const now=point.closeTime;expect(advanceSignalWatermark(undefined,point,now,300,true).notify).toBe(false);expect(advanceSignalWatermark(now,point,now,300,true).notify).toBe(false);expect(advanceSignalWatermark(now+300,point,now,300,true).notify).toBe(false);expect(advanceSignalWatermark(now-300,point,now,300,false).notify).toBe(false);expect(advanceSignalWatermark(now-300,point,now+301,300,true).notify).toBe(false);expect(advanceSignalWatermark(now-300,point,now,300,true).notify).toBe(true);});
});
