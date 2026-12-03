import {it,expect,vi,afterEach} from 'vitest';
vi.mock('@/lib/security/secretVault',()=>({resolveProviderCredential:async()=>({enabled:true,apiKey:'test_key_only',apiKeys:['test_key_only']})}));
import {subscribeTwelveStream} from '@/lib/market/twelveStream';
class Socket{
 static OPEN=1;static instances:Socket[]=[];readyState=1;
 onopen:(()=>void)|null=null;onclose:(()=>void)|null=null;onerror:(()=>void)|null=null;onmessage:((e:{data:string})=>void)|null=null;
 send=vi.fn();close=vi.fn(()=>this.onclose?.());
 constructor(){Socket.instances.push(this);}
}
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();Socket.instances=[];});
it('shares an upstream symbol subscription, handles coarse timestamps and closes on last unsubscribe',async()=>{
 vi.useFakeTimers();vi.stubGlobal('WebSocket',Socket);
 const one=vi.fn(),two=vi.fn();const off1=subscribeTwelveStream('EUR/USD',one),off2=subscribeTwelveStream('EUR/USD',two);
 await Promise.resolve();await Promise.resolve();
 expect(Socket.instances).toHaveLength(1);const socket=Socket.instances[0]!;socket.onopen?.();
 expect(socket.send).toHaveBeenCalledWith(JSON.stringify({action:'subscribe',params:{symbols:'EUR/USD'}}));
 const timestamp=Math.floor(Date.now()/1000);
 for(const price of [1.11,1.11,1.12])socket.onmessage?.({data:JSON.stringify({event:'price',symbol:'EUR/USD',timestamp,price})});
 expect(one).toHaveBeenCalledTimes(2);expect(two).toHaveBeenCalledTimes(2);
 off1();expect(socket.close).not.toHaveBeenCalled();off2();expect(socket.close).toHaveBeenCalledTimes(1);
 expect(vi.getTimerCount()).toBe(0);
});
