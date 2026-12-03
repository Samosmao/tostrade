import {describe,it,expect} from 'vitest';
import {getBinanceDataset} from '@/lib/market/binanceLive';
import {computeConfluence} from '@/lib/indicators/confluence';
import {TIMEFRAME_METADATA,type Timeframe} from '@/types/market';
describe.runIf(process.env.RUN_NET==='1')('BUY/SELL arrows stay sparse',()=>{
 it('counts arrows per timeframe',async()=>{
  for(const tf of ['M5','M15','H1'] as Timeframe[]){
   const d=await getBinanceDataset({timeframe:tf,limit:250});
   const pts=computeConfluence(d.candles,TIMEFRAME_METADATA[tf].seconds,Math.floor(Date.now()/1000));
   let prev='WAIT',n=0;const last:Record<string,number>={BUY:-1e9,SELL:-1e9};const raw=pts.filter(p=>p.action!=='WAIT').length;
   pts.forEach((p,i)=>{if(p.action!=='WAIT'&&p.action!==prev&&i-last[p.action]!>=8){n++;last[p.action]=i;}prev=p.action;});
   console.log('MARKS',tf,'bars',pts.length,'raw',raw,'arrows',n);
   expect(n).toBeLessThan(40);
  }
 },30000);
});
