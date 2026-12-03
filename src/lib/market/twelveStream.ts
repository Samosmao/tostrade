import {createHash} from 'node:crypto';
import {resolveProviderCredential} from '@/lib/security/secretVault';
import type {ProviderTick} from './streamCandles';
type Listener=(tick:ProviderTick|null,status?:string)=>void;
type Channel={listeners:Set<Listener>;socket:WebSocket|null;timer:ReturnType<typeof setTimeout>|null;heartbeat:ReturnType<typeof setInterval>|null;attempt:number;last:ProviderTick|null;generation:number;credentialId?:string};
const root=globalThis as typeof globalThis & {goldvisionStreams?:Map<string,Channel>};
const channels=root.goldvisionStreams??=new Map<string,Channel>();
/** One shared upstream subscription per active symbol, never one per browser. */
export function subscribeTwelveStream(symbol:string,listener:Listener){
 let channel=channels.get(symbol);
 if(!channel){channel={listeners:new Set(),socket:null,timer:null,heartbeat:null,attempt:0,last:null,generation:0};channels.set(symbol,channel);}
 const current=channel;current.listeners.add(listener);
 const broadcast=(tick:ProviderTick|null,status?:string)=>{for(const fn of current.listeners)fn(tick,status);};
 const connect=async()=>{
  if(!current.listeners.size)return;
  const generation=++current.generation;
  try{
   const cred=await resolveProviderCredential('TWELVE_DATA');
   if(generation!==current.generation || !current.listeners.size)return;
   if(!cred.enabled || !cred.apiKey){broadcast(null,'DISCONNECTED');schedule();return;}
   const keys=cred.apiKeys??[cred.apiKey];
   // Stable symbol assignment; no cycling keys to bypass a provider cooldown.
   const hash=[...symbol].reduce((sum,c)=>sum+c.charCodeAt(0),0);
   const key=keys[hash%keys.length]!;
   const credentialId=createHash('sha256').update(key).digest('hex');
   if([...channels.values()].filter(c=>c!==current&&c.socket&&c.credentialId===credentialId).length>=3){current.attempt=6;broadcast(null,'STREAM_UNAVAILABLE');schedule();return;}
   current.credentialId=credentialId;
   const ws=new WebSocket('wss://ws.twelvedata.com/v1/quotes/price?apikey='+encodeURIComponent(key));current.socket=ws;
   const handshake=setTimeout(()=>{if(ws.readyState!==WebSocket.OPEN)ws.close();},15000);
   ws.onopen=()=>{clearTimeout(handshake);ws.send(JSON.stringify({action:'subscribe',params:{symbols:symbol}}));
    current.heartbeat=setInterval(()=>{if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({action:'heartbeat'}));void resolveProviderCredential('TWELVE_DATA').then(latest=>{if(!latest.enabled || !(latest.apiKeys??[latest.apiKey]).includes(key))ws.close();}).catch(()=>ws.close());},10000);};
   ws.onmessage=event=>{try{
    const b=JSON.parse(String(event.data));
    if(b.event==='price' && b.symbol===symbol){
     const tick={symbol,timestamp:Number(b.timestamp),price:Number(b.price)};const now=Date.now()/1000;
     if(!Number.isFinite(tick.price)||tick.price<=0||!Number.isInteger(tick.timestamp)||tick.timestamp>now+5||now-tick.timestamp>180)return;
     if(current.last && (tick.timestamp<current.last.timestamp || tick.timestamp===current.last.timestamp && tick.price===current.last.price))return;
     current.attempt=0;current.last=tick;broadcast(tick);
    }else if(b.event==='subscribe-status' && (b.status==='error'||b.fails?.length)){
     broadcast(null,'STREAM_UNAVAILABLE');current.attempt=6;ws.close();
    }
   }catch{/* Malformed events never alter prices or enter logs. */}};
   ws.onerror=()=>{broadcast(null,'DISCONNECTED');ws.close();};
   ws.onclose=()=>{clearTimeout(handshake);if(current.heartbeat)clearInterval(current.heartbeat);current.heartbeat=null;current.socket=null;if(current.listeners.size){broadcast(null,'DISCONNECTED');schedule();}};
  }catch{broadcast(null,'DISCONNECTED');schedule();}
 };
 const schedule=()=>{if(current.timer||!current.listeners.size)return;const delay=Math.min(60000,1000*2**current.attempt++);current.timer=setTimeout(()=>{current.timer=null;void connect();},delay);};
 if(!current.socket&&!current.timer)void connect();
 if(current.last)listener(current.last);
 return ()=>{current.listeners.delete(listener);if(!current.listeners.size){current.generation++;if(current.timer)clearTimeout(current.timer);if(current.heartbeat)clearInterval(current.heartbeat);current.socket?.close();channels.delete(symbol);}};
}
