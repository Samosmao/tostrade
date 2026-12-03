import { MarketSymbolSchema, FeedError } from '@/lib/market/twelveDataLive';
import { eventsForAi, getCalendar } from '@/lib/news/newsService';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { buildCompactMarketSnapshot, runGroqMarketAnalysis } from '@/lib/ai/groqService';
import { runPanel } from '@/lib/ai/panel';
import { prisma } from '@/lib/db/prisma';
import { computeAllIndicators } from '@/lib/indicators/engine';
import { activeFeed, getDeskDataset } from '@/lib/market/deskFeed';
import { toDeskSymbol } from '@/lib/market/symbols';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { checkRateLimit, getClientIp } from '@/lib/security/rateLimit';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';
import { evaluateTechnicalSignal } from '@/lib/signals/generator';
import { getStrategyById } from '@/lib/strategies/presets';
import { computeConfluence } from '@/lib/indicators/confluence';
import { TIMEFRAME_METADATA, type Timeframe } from '@/types/market';
import { TimeframeSchema } from '@/types/market';
import { StrategyConfigSchema } from '@/types/strategy';

const AIAnalyzeRequestSchema = z.object({
  reasoningEffort: z.enum(['medium', 'high']).default('medium'),
  symbol: MarketSymbolSchema,
  timeframe: TimeframeSchema.default('M15'),
  strategyId: z.string().optional(),
  customStrategy: StrategyConfigSchema.optional(),
  preferredProvider: z.enum(['binance', 'twelvedata', 'secondary', 'tertiary', 'demo']).optional(),
  allowDemoFallback: z.boolean().default(true),
});

export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) {
    return NextResponse.json({ error: 'CSRF origin verification failed.' }, { status: 403 });
  }

  // Strictly enforce session authentication so the Groq endpoint is never a public proxy
  const dbActor = await getAuthenticatedDatabaseActor(req);
  if (!dbActor) {
    return NextResponse.json(
      { error: 'Unauthorized. Authenticated session is required for AI analysis.' },
      { status: 401 }
    );
  }

  const aiConfig = await prisma.aIConfiguration
    .findUnique({ where: { id: 'default' } });

  if (aiConfig && !aiConfig.aiEnabled) {
    return NextResponse.json(
      { error: 'AI Analysis is currently disabled by the Super Administrator.' },
      { status: 403 }
    );
  }

  if (!dbActor.user.aiAccessAllowed) {
    return NextResponse.json(
      { error: 'AI Analysis access is restricted for your account.' },
      { status: 403 }
    );
  }
  if (dbActor.user.role === 'USER' && aiConfig && !aiConfig.allowUserRoleAiAccess) {
    return NextResponse.json(
      { error: 'AI Analysis is currently restricted to Administrator accounts.' },
      { status: 403 }
    );
  }

  const dailyLimit =
    dbActor.user.aiQuotaOverride ?? aiConfig?.dailyRequestLimitPerUser ?? 25;
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const usedToday = await prisma.aIUsageRecord
    .count({
      where: {
        userId: dbActor.user.id,
        createdAt: { gte: since24h },
      },
    });

  if (usedToday >= dailyLimit && dbActor.user.role !== 'SUPER_ADMIN') {
    return NextResponse.json(
      {
        error: `Daily AI request quota (${dailyLimit}/day) reached for your account.`,
      },
      { status: 429 }
    );
  }

  const ip = getClientIp(req);
  const rl = checkRateLimit(ip, 'AI_ANALYSIS');
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'AI analysis rate limit exceeded. Please wait before requesting another analysis.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } }
    );
  }

  const bodyResult = await parseSafeJsonBody(req, 65536);
  if (!bodyResult.ok) {
    return NextResponse.json({ error: bodyResult.error }, { status: bodyResult.status });
  }

  const parsed = AIAnalyzeRequestSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid AI analysis request payload.', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { symbol, timeframe, strategyId, customStrategy, preferredProvider, allowDemoFallback } =
    parsed.data;
  const strategy = customStrategy ?? getStrategyById(strategyId ?? 'preset-ema-trend');
  const startedAt = performance.now();

  try {
    // Step 1: Retrieve validated market data
    // The same feed as the price on screen and the signal desk (the Exness broker feed when it is set up),
    // so the analysis never talks about a different price from the one the member is looking at.
    void preferredProvider; void allowDemoFallback;
    const feed = await activeFeed(toDeskSymbol(symbol));
    const rawDataset = await getDeskDataset({ symbol, timeframe, limit: 250, source: feed });
    const livePrice = Number.isFinite(rawDataset.quote?.price) && rawDataset.quote.price > 0 ? rawDataset.quote.price : undefined;

    const now = Math.floor(Date.now() / 1000);
    const dataset = { ...rawDataset, candles: rawDataset.candles.filter(bar => bar.isConfirmed && bar.time + TIMEFRAME_METADATA[timeframe].seconds <= now) };
    const frames: Timeframe[] = ['M5', 'M15', 'M30', 'H1', 'H4', 'D1'];
    const multiTimeframe = [];
    const frameCandles = new Map<Timeframe, typeof dataset.candles>();
    for (const frame of frames) {
      try {
        const data = frame === timeframe ? dataset : await getDeskDataset({ symbol, timeframe: frame, limit: 250, source: feed });
        const closed = data.candles.filter(bar => bar.isConfirmed && bar.time + TIMEFRAME_METADATA[frame].seconds <= now);
        frameCandles.set(frame,closed);
        const point = computeConfluence(closed, TIMEFRAME_METADATA[frame].seconds, now).at(-1);
        // After a weekend or a daily break the last closed H4 or D1 bar is old although the feed is live.
        // A bar that is forming right now proves the feed is current, so the frame counts as fresh.
        const forming = data.candles.at(-1);
        const feedIsCurrent = Boolean(forming && forming.time <= now && forming.time + TIMEFRAME_METADATA[frame].seconds > now);
        const fresh = !data.isStale && !data.isDemo && Boolean(point && (feedIsCurrent || now - point.closeTime <= TIMEFRAME_METADATA[frame].staleThresholdSeconds));
        multiTimeframe.push({ timeframe: frame, available: fresh, point, indicators: computeAllIndicators(closed, {...strategy.indicatorParams,priceUnit:symbol==='XAU/USD'?.01:10 ** -(data.digits??5)}).summary });
      } catch { multiTimeframe.push({ timeframe: frame, available: false, point: undefined, indicators: undefined }); }
    }
    const directions = multiTimeframe.map(frame => frame.point?.action);
    const allFresh = multiTimeframe.every(frame => frame.available);
    const confirmed = allFresh && directions.every(direction => direction === directions[0] && direction !== 'WAIT');

    // Step 2: Calculate indicators
    const indicators = computeAllIndicators(dataset.candles, {...strategy.indicatorParams,priceUnit:symbol==='XAU/USD'?.01:10 ** -(dataset.digits??5)});

    // Step 3: Evaluate deterministic technical conditions
    const technicalSignal = evaluateTechnicalSignal({ symbol,
      htfCandles:frameCandles.get(strategy.trendConfirmationTimeframe)??[],
      candles: dataset.candles,
      strategy,
      timeframe,
      provider: dataset.provider,
      providerName: dataset.providerName,
      isDemo: dataset.isDemo,
      isStale: dataset.isStale || !allFresh,
    });

    // Step 4-8: Prepare compact snapshot, query Groq, validate JSON, and cross-check Entry/TP/SL
    const analysisInput = { symbol,
      timeframe,
      candles: dataset.candles,
      indicators,
      strategy,
      technicalSignal,
      providerName: dataset.providerName,
      isDemoData: dataset.isDemo,
      livePrice,
      isStale: dataset.isStale || !allFresh,
      reasoningEffort: parsed.data.reasoningEffort,
      multiTimeframe,
      economicEvents: eventsForAi(await getCalendar().catch(() => []), now),
    };
    // The narrative model and the voting panel run in parallel on the same snapshot.
    const [analysis, panel] = await Promise.all([
      // Both must finish inside the proxy's 30 s: a slow model is dropped and the page still gets its answer.
      runGroqMarketAnalysis({ ...analysisInput, budgetMs: 24_000 }),
      runPanel({ ...buildCompactMarketSnapshot(analysisInput), multiTimeframe: multiTimeframe.map(f => ({ timeframe: f.timeframe, action: f.point?.action, regime: f.point?.regime, sentiment: f.point?.sentiment })) }, technicalSignal.direction, 24_000)
        .catch(() => null),
    ]);
    // With a panel of two or more models, a trade direction needs their confirmation too.
    const panelBlocks = Boolean(panel?.active && !panel.confirmed);
    if (panelBlocks) { analysis.direction = 'NO_TRADE'; analysis.entry = null; analysis.stopLoss = null; analysis.tp1 = null; analysis.tp2 = null; analysis.tp3 = null; analysis.riskReward = null; }
    if (!confirmed) { analysis.direction = 'NO_TRADE'; analysis.entry = null; analysis.stopLoss = null; analysis.tp1 = null; analysis.tp2 = null; analysis.tp3 = null; analysis.riskReward = null; }

    const latencyMs = Math.round(performance.now() - startedAt);
    await prisma.aIUsageRecord
      .create({
        data: {
          userId: dbActor.user.id,
          timeframe,
          strategyId: strategy.id,
          modelUsed: analysis.modelUsed,
          usedLiveGroqApi: analysis.usedLiveGroqApi,
          success: true,
          latencyMs,
        },
      })
      .catch(() => null);

    return NextResponse.json(
      {
        analysis,
        multiTimeframe,
        marketAnalysis: {
          action: analysis.direction === 'NO_TRADE' ? 'WAIT' : analysis.direction,
          market_regime: multiTimeframe.find(frame => frame.timeframe === timeframe)?.point?.regime ?? 'unknown',
          trend_direction: analysis.marketTrend,
          entry_price: analysis.entry, stop_loss: analysis.stopLoss, take_profit_1: analysis.tp1, take_profit_2: analysis.tp2,
          risk_reward: analysis.riskReward,
          evidence: multiTimeframe.map(frame => ({ timeframe: frame.timeframe, rules: frame.point?.rules ?? [], available: frame.available })),
          invalidation_conditions: analysis.invalidationConditions,
          data_timestamp: analysis.dataTimestamp,
          data_freshness: allFresh ? 'FRESH' : 'DATA_UNAVAILABLE',
          warnings: [...analysis.validationNotes, ...(!confirmed ? ['Timeframes disagree or data unavailable; WAIT required.'] : [])],
        },
        technicalSignal,
        panel,
        waitReason: analysis.direction !== 'NO_TRADE' ? null
          : !allFresh ? 'WAIT: live data is missing for at least one timeframe (market closed or feed delayed).'
          : !confirmed ? `WAIT: the six timeframes do not all agree (${multiTimeframe.map(f => `${f.timeframe} ${f.point?.action ?? '?'}`).join(', ')}). A trade is shown only when all six match.`
          : panelBlocks ? 'WAIT: fewer than 2 models confirm the direction.'
          : technicalSignal.direction === 'NO_TRADE' ? 'WAIT: the strategy rules found no setup.' : 'WAIT: the report model did not agree with the strategy rules.',
      },
      { status: 200 }
    );
  } catch (err) {
    if(err instanceof FeedError) return NextResponse.json({error:err.status,liveState:err.status},{status:err.status==='RATE_LIMITED'?429:503,headers:{'Retry-After':'60'}});
    const latencyMs = Math.round(performance.now() - startedAt);
    const errMsg = err instanceof Error ? err.message : 'AI analysis failed.';
    await prisma.aIUsageRecord
      .create({
        data: {
          userId: dbActor.user.id,
          timeframe,
          strategyId: strategy.id,
          modelUsed: aiConfig?.modelId ?? 'llama-3.3-70b-versatile',
          usedLiveGroqApi: false,
          success: false,
          latencyMs,
          errorMessage: errMsg.slice(0, 300),
        },
      })
      .catch(() => null);

    return NextResponse.json(
      {
        error: 'DATA UNAVAILABLE',
        message: errMsg,
      },
      { status: 503 }
    );
  }
}
