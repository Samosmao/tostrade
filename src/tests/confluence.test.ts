import { describe,expect,it } from 'vitest';
import { computeConfluence, defaultConfluence } from '@/lib/indicators/confluence';
import { backtestConfluence } from '@/lib/indicators/confluenceValidation';
const start=Date.UTC(2026,0,1)/1000;
const bars=Array.from({length:400},(_,i)=>({time:start+i*300,open:2000+i,high:2002+i,low:1999+i,close:2001+i,volume:1,isConfirmed:true}));
describe('GoldVision causal confluence',()=>{
 it('excludes unfinished candles',()=>{expect(computeConfluence(bars,300,start+300*100+150)).toHaveLength(100);});
 it('future bars cannot alter earlier signals',()=>{const prefix=computeConfluence(bars.slice(0,320),300,Infinity);const full=computeConfluence(bars,300,Infinity);expect(full.slice(0,320)).toEqual(prefix);});
 it('five rules and sentiment remain deterministic',()=>{const result=computeConfluence(bars,300,Infinity);expect(result.at(-1)?.rules).toHaveLength(5);expect(result.every(p=>Math.abs(p.sentiment)<=100)).toBe(true);expect(result.slice(0,30).every(p=>p.action==='WAIT')).toBe(true);});
 it('uses previous-day references rather than current-day extremes',()=>{const result=computeConfluence(bars,300,Infinity);expect(result[300]?.previousHigh).toBe(2289);expect(result[300]?.previousLow).toBe(1999);});
 it('backtest enters after confirmation and accounts for costs',()=>{const a=backtestConfluence(bars,300,{...defaultConfluence,minimumRules:1},0);const b=backtestConfluence(bars,300,{...defaultConfluence,minimumRules:1},1);expect(a.trades.length).toBeGreaterThan(0);expect(a.trades[0]!.net-b.trades[0]!.net).toBe(1);expect(a.trades[0]!.entryTime).toBeGreaterThan(start+30*300);});
});
