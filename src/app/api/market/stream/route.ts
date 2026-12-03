import { checkRateLimit, getClientIp } from '@/lib/security/rateLimit';
import { NextRequest } from 'next/server';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { TimeframeSchema } from '@/types/market';
import { MarketSymbolSchema } from '@/lib/market/twelveDataLive';
import { cachedFeedDataset, getDeskDataset, subscribeFeedStream, toFeedId, type FeedId } from '@/lib/market/deskFeed';
import { isDeskSymbol } from '@/lib/market/symbols';
import { isSymbolEnabled } from '@/lib/market/enabledSymbols';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Real-time price over SSE for one desk symbol. One shared upstream socket per feed and process, never one per browser. */
export async function GET(req: NextRequest) {
  const limit = checkRateLimit('stream:' + getClientIp(req), 'MARKET_DATA');
  if (!limit.allowed) return new Response(null, { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } });
  if (!(await getAuthenticatedDatabaseActor(req))) return new Response(null, { status: 401 });
  const parsedSymbol = MarketSymbolSchema.safeParse(req.nextUrl.searchParams.get('symbol') ?? undefined);
  const timeframe = TimeframeSchema.safeParse(req.nextUrl.searchParams.get('timeframe'));
  if (!parsedSymbol.success || !timeframe.success || !isDeskSymbol(parsedSymbol.data)) return new Response(null, { status: 400 });
  const symbol = parsedSymbol.data;
  if (!(await isSymbolEnabled(symbol))) return new Response(null, { status: 403 });
  let cleanup = () => {};
  const body = new ReadableStream({
    start(controller) {
      let ended = false;
      let unsubscribe = () => {};
      let refreshing = false;
      // Ticks must come from the same feed as the candles they are applied to. The feed can change
      // (Exness connected, or Exness down and Binance standing in), so the subscription follows the data.
      let feed: FeedId | null = null;
      const encoder = new TextEncoder();
      controller.enqueue(encoder.encode('retry: 3000\n\n'));
      const send = (value: unknown) => { if (!ended) try { controller.enqueue(encoder.encode('data: ' + JSON.stringify(value) + '\n\n')); } catch { cleanup(); } };
      const follow = (next: FeedId) => {
        if (ended || next === feed) return;
        unsubscribe();
        feed = next;
        unsubscribe = subscribeFeedStream(next, (tick, status) => {
          if (!tick) { send({ streamStatus: status }); return; }
          const current = cachedFeedDataset(next, timeframe.data, symbol);
          send({ tick, streamStatus: 'STREAMING', bid: current?.quote.bid, ask: current?.quote.ask });
        }, symbol);
      };
      const refresh = async () => {
        if (ended || refreshing) return;
        refreshing = true;
        try {
          if (!(await getAuthenticatedDatabaseActor(req))) { cleanup(); return; }
          const dataset = await getDeskDataset({ symbol, timeframe: timeframe.data, limit: 500 });
          send({ dataset, streamStatus: 'STREAMING' });
          follow(toFeedId(dataset.provider));
        } catch { send({ streamStatus: 'REST_UNAVAILABLE' }); } finally { refreshing = false; }
      };
      const heartbeat = setInterval(() => send({ heartbeat: true }), 15000);
      // Candle confirmation/resync only; prices themselves arrive tick by tick.
      const resync = setInterval(() => void refresh(), 60000);
      cleanup = () => { if (ended) return; ended = true; clearInterval(heartbeat); clearInterval(resync); unsubscribe(); req.signal.removeEventListener('abort', cleanup); try { controller.close(); } catch { /* already closed */ } };
      req.signal.addEventListener('abort', cleanup, { once: true });
      void refresh();
    },
    cancel() { cleanup(); },
  });
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-store, no-transform', 'X-Accel-Buffering': 'no', 'Connection': 'keep-alive' } });
}
