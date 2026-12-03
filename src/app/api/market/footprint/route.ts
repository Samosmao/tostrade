import { NextRequest, NextResponse } from 'next/server';
import { activeFeed, getDeskDataset, type FeedId } from '@/lib/market/deskFeed';
import { isSymbolEnabled } from '@/lib/market/enabledSymbols';
import { FOOTPRINT_LOWER, buildFootprint, rowSizeFor } from '@/lib/market/footprint';
import { isDeskSymbol } from '@/lib/market/symbols';
import { checkRateLimit, getClientIp } from '@/lib/security/rateLimit';
import { TIMEFRAME_METADATA, TimeframeSchema } from '@/types/market';

export const dynamic = 'force-dynamic';

/** Volume footprint of the latest chart candles, built from lower-timeframe candles of the same feed as the chart. */
export async function GET(req: NextRequest) {
  const rl = checkRateLimit(getClientIp(req), 'MARKET_DATA');
  if (!rl.allowed) return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } });

  const { searchParams } = new URL(req.url);
  const symbol = searchParams.get('symbol') ?? '';
  const timeframe = TimeframeSchema.safeParse(searchParams.get('timeframe') ?? 'M15');
  const sourceParam = searchParams.get('source');
  if (!isDeskSymbol(symbol) || !timeframe.success || (sourceParam && sourceParam !== 'exness' && sourceParam !== 'binance')) {
    return NextResponse.json({ error: 'Invalid query parameters.' }, { status: 400 });
  }
  if (!(await isSymbolEnabled(symbol))) return NextResponse.json({ error: 'MARKET_OFF', message: 'This market is switched off.' }, { status: 403 });

  const lowerTf = FOOTPRINT_LOWER[timeframe.data];
  if (!lowerTf) return NextResponse.json({ error: 'TIMEFRAME_UNSUPPORTED', message: 'Footprint needs M5 or a higher timeframe.' }, { status: 400 });

  try {
    // The chart says which feed it shows; the footprint must come from the same one or its prices would not line up.
    const feed: FeedId = sourceParam ? (sourceParam as FeedId) : await activeFeed(symbol);
    const [parent, lower] = await Promise.all([
      getDeskDataset({ symbol, timeframe: timeframe.data, limit: 500, source: feed }),
      getDeskDataset({ symbol, timeframe: lowerTf, limit: 500, source: feed }),
    ]);
    const parentSeconds = TIMEFRAME_METADATA[timeframe.data].seconds;
    const firstLower = lower.candles[0]?.time ?? 0;
    const parents = parent.candles.filter((c) => c.time + parentSeconds > firstLower);
    const rowSize = rowSizeFor(parents);
    const bars = buildFootprint({ lower: lower.candles, parentTimes: parents.map((c) => c.time), parentSeconds, rowSize });
    return NextResponse.json({
      symbol, timeframe: timeframe.data, lower: lowerTf, provider: feed, rowSize,
      // Exness reports how many times the price changed; Binance reports contracts traded.
      volumeKind: feed === 'exness' ? 'tick' : 'traded',
      bars,
    });
  } catch (err) {
    return NextResponse.json({ error: 'DATA UNAVAILABLE', message: err instanceof Error ? err.message : 'Footprint data unavailable.' }, { status: 503 });
  }
}
