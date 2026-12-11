import { buildCompactMarketSnapshot } from '@/lib/ai/groqService';
import { runPanel, type PanelResult } from '@/lib/ai/panel';
import { queueAutoTrades } from '@/lib/autotrade';
import { pushPreNewsResearch, pushSignal } from '@/lib/push/push';
import { prisma } from '@/lib/db/prisma';
import { computeConfluence } from '@/lib/indicators/confluence';
import { computeAllIndicators } from '@/lib/indicators/engine';
import { activeFeed, feedProviderName, getDeskDataset, toFeedId, type FeedId } from '@/lib/market/deskFeed';
import { getMarketStatus } from '@/lib/market/calendar';
import { isSymbolEnabled } from '@/lib/market/enabledSymbols';
import { DEFAULT_SYMBOL, DESK_SYMBOL_IDS, DESK_SYMBOLS, ladderLevels, toDeskSymbol, type DeskSymbol } from '@/lib/market/symbols';
import { exitAdvised, setExitAdvice } from '@/lib/exness/exitAdvice';
import { parseBrokerState } from '@/lib/exness/executorLogic';
import { cambodiaTime, eventsForAi, findNewsHold, getCalendar, getHeadlines, headlinesForAi, type EconEvent } from '@/lib/news/newsService';
import { findPreNewsTarget, runPreNewsAiResearch } from '@/lib/news/newsAiResearch';
import { signalCautions } from '@/lib/signals/cautions';
import { runIntelligentXauDemoPass } from '@/lib/signals/intelligentDemoRunner';
import { balancedScalpCooldownBlocks, balancedScalpLevels } from '@/lib/signals/balancedScalpM5';
import { evaluateXauM15Fvg, INTELLIGENT_XAU, isXauActiveSession, XAU_H1_BREAKOUT, XAU_M15_FVG } from '@/lib/signals/intelligentXauEngine';
import { BTC_H1_FVG, evaluateBtcH1Fvg, evaluateIntelligentBtc, INTELLIGENT_BTC, intelligentBtcLevels } from '@/lib/signals/intelligentBtcEngine';
import { evaluateTechnicalSignal } from '@/lib/signals/generator';
import { EXTRA_STRATEGY_IDS, deltaDivergence, fetchGoldFlow, smcPullback, type ExtraSetup } from '@/lib/signals/extra';
import { MEMORY_MIN, buildLossMemory, memoryCautions, sessionOf } from '@/lib/signals/lossMemory';
import { adx, classifyRegime } from '@/lib/signals/regime';
import { cooldownBlocks, SCORE, scoreLevels, scoreNow, spreadAllows } from '@/lib/signals/scoreEngine';
import { SCAN_STRATEGIES, getStrategySelections } from '@/lib/signals/strategySelection';
import { TIMEFRAME_METADATA, type OHLCVCandle, type Timeframe } from '@/types/market';
import type { TechnicalSignal } from '@/types/signal';
import type { StrategyConfig } from '@/types/strategy';

/**
 * Server-side signal desk, one pass per desk symbol (gold on weekdays, bitcoin every day).
 * Every minute: (1) score running signals against closed M1 candles (TP1 / TP2 / SL / expired),
 * (2) run every built-in strategy on each scan timeframe, and when the strategies lean one way,
 * ask the AI panel to confirm before a signal is recorded. Prices are stored in the feed's own
 * price space; the browser applies the broker offset.
 */

/** Owner's choice: signals on M15 only. Other timeframes are still read as context (H1 must agree). */
export const SCAN_TIMEFRAMES: Timeframe[] = ['M15'];
export const SCAN_SYMBOLS: DeskSymbol[] = DESK_SYMBOL_IDS;
const CONTEXT_FRAMES: Timeframe[] = ['M5', 'M15', 'M30', 'H1', 'H4', 'D1'];
const HIGHER: Partial<Record<Timeframe, Timeframe>> = { M1: 'M5', M5: 'M15', M15: 'H1', M30: 'H1', H1: 'H4', H4: 'D1' };
const STRATEGIES = SCAN_STRATEGIES;

export type ScanResultCode = 'SIGNAL' | 'OPEN_EXISTS' | 'NO_SETUP' | 'MIXED' | 'AGAINST_TREND' | 'NOT_CONFIRMED' | 'ALREADY_CHECKED' | 'MARKET_CLOSED' | 'NO_DATA' | 'NEWS_HOLD' | 'SIDEWAYS';
export interface ScanOutcome {
  symbol: DeskSymbol;
  timeframe: Timeframe;
  result: ScanResultCode;
  message: string;
  signalId?: string;
  panel?: PanelResult | null;
  strategiesFor?: number;
  strategiesAgainst?: number;
}

interface ScannerState {
  running: boolean;
  timer: ReturnType<typeof setInterval> | null;
  lastRunAt: number | null;
  /** What the last pass found, per symbol. */
  notes: Map<DeskSymbol, string>;
  /** Last closed candle evaluated per symbol and timeframe, so each candle is judged once. */
  evaluated: Map<string, number>;
  /** How many strategies the last pass ran on each market. */
  strategyCount: Map<DeskSymbol, number>;
  /** Latest trend strength (ADX 14) on the scan timeframe, and the level the admin's regime rule asks for. */
  trend?: Map<DeskSymbol, { adx: number | null; needed: number | null; score?: number | null }>;
}
const g = globalThis as unknown as { __gvScannerV3?: ScannerState };
const state: ScannerState = (g.__gvScannerV3 ??= { running: false, timer: null, lastRunAt: null, notes: new Map(), evaluated: new Map(), strategyCount: new Map() });

export function scannerStatus() {
  const symbols = SCAN_SYMBOLS.map((symbol) => ({ symbol, code: DESK_SYMBOLS[symbol].code, note: state.notes.get(symbol) ?? 'Starting', strategies: state.strategyCount.get(symbol) ?? STRATEGIES.length, adx: state.trend?.get(symbol)?.adx ?? null, adxNeeded: state.trend?.get(symbol)?.needed ?? null, score: state.trend?.get(symbol)?.score ?? null, scoreNeeded: symbol === DEFAULT_SYMBOL ? SCORE.minScore : null }));
  return { lastRunAt: state.lastRunAt, note: symbols.map((s) => `${s.code}: ${s.note}`).join(' | '), timeframes: SCAN_TIMEFRAMES, strategies: STRATEGIES.length, symbols };
}

type Frames = Map<Timeframe, OHLCVCandle[]>;

/** Every frame of one pass comes from the same feed: prices from two feeds must never meet in one decision. */
async function loadFrames(symbol: DeskSymbol, feed: FeedId, extra?: Timeframe): Promise<Frames> {
  const now = Math.floor(Date.now() / 1000);
  const frames: Frames = new Map();
  const wanted = extra && !CONTEXT_FRAMES.includes(extra) ? [...CONTEXT_FRAMES, extra] : CONTEXT_FRAMES;
  for (const tf of wanted) {
    try {
      const data = await getDeskDataset({ symbol, timeframe: tf, limit: 250, source: feed });
      const closed = data.candles.filter((bar) => bar.isConfirmed && bar.time + TIMEFRAME_METADATA[tf].seconds <= now);
      const last = closed.at(-1);
      // A frame whose newest closed candle is too old would produce signals on dead data. After a weekend the last
      // closed H1, H4 or D1 bar is old although the market is live again: a bar forming right now proves the feed is current.
      const forming = data.candles.at(-1);
      const feedIsCurrent = Boolean(forming && forming.time <= now && forming.time + TIMEFRAME_METADATA[tf].seconds > now);
      if (last && !data.isStale && (feedIsCurrent || now - (last.time + TIMEFRAME_METADATA[tf].seconds) <= TIMEFRAME_METADATA[tf].staleThresholdSeconds)) frames.set(tf, closed);
    } catch { /* frame unavailable this round */ }
  }
  return frames;
}

/** Latest traded price. Strategies price their setup at the last closed candle; a signal must be entered at what the market shows now. */
async function livePrice(symbol: DeskSymbol, feed: FeedId): Promise<number | null> {
  try { const p = (await getDeskDataset({ symbol, timeframe: 'M1', limit: 30, source: feed })).quote.price; return Number.isFinite(p) && p > 0 ? p : null; } catch { return null; }
}
/** Live price plus bid/ask when the feed reports them (not every provider does). */
async function liveQuote(symbol: DeskSymbol, feed: FeedId): Promise<{ price: number | null; bid: number | null; ask: number | null }> {
  try {
    const q = (await getDeskDataset({ symbol, timeframe: 'M1', limit: 30, source: feed })).quote;
    const price = Number.isFinite(q.price) && q.price > 0 ? q.price : null;
    const bid = typeof q.bid === 'number' && Number.isFinite(q.bid) ? q.bid : null;
    const ask = typeof q.ask === 'number' && Number.isFinite(q.ask) ? q.ask : null;
    return { price, bid, ask };
  } catch { return { price: null, bid: null, ask: null }; }
}
/** How far price may drift from the setup, as a share of the stop distance, before the entry is considered missed. */
const MAX_DRIFT = 0.3;
/** Gold keeps the $3.15 entry window it had with the 10.5 stop, so the tighter 7 stop does not also shrink it. */
const DRIFT_FLOOR: Record<string, number> = { 'XAU/USD': 3.15 };
/** Candles during which an unresolved signal blocks the next one on its symbol and timeframe. */
const BLOCK_BARS = 3;
/** How often the scanner looks again at the same candle. */
const RECHECK_SECONDS = 300;
/** Average confidence the agreeing AI models must report. This is the models' own estimate, not a measured win rate. */
// Lowered from 80: production logs (goldvision-ai-standby, 28 Nov) show a clean BTCUSD setup — strategies agreed,
// higher timeframe agreed, AI panel agreed on direction — refused only for landing at 73% average confidence.
// That is the panel's own agreement, not a coin flip; refusing it was leaving real, aligned setups on the table.
const MIN_AI_CONFIDENCE = 72;

/** The calendar is a help, not a dependency: if it cannot be read, the desk carries on without it. */
const calendar = () => getCalendar().catch(() => [] as EconEvent[]);
const holdMessage = (code: string, e: EconEvent) => `${code} signals are paused for ${e.title} (USD, high impact) at ${cambodiaTime(e.time)} Cambodia time. They resume 15 minutes after the release.`;

const usable = (s: TechnicalSignal) => s.entry != null && s.stopLoss != null && s.tp1 != null && s.tp2 != null;

/**
 * Gold M15: the trend score engine (lib/signals/scoreEngine.ts). One signal when the score first reaches +4 or -4,
 * and no new one while that signal is still running. Stop and targets come from ATR and are measured from the live price.
 */
async function evaluateScore(symbol: DeskSymbol, tf: Timeframe, frames: Frames, candles: OHLCVCandle[], manual: boolean, feed: FeedId, adxNow: number | null): Promise<ScanOutcome> {
  const code = DESK_SYMBOLS[symbol].code;
  const base = { symbol, timeframe: tf };
  const now = scoreNow(candles, frames.get('H1') ?? [], TIMEFRAME_METADATA[tf].seconds, TIMEFRAME_METADATA.H1.seconds);
  const read = now.read;
  const seen = state.trend?.get(symbol);
  if (seen) seen.score = read?.score ?? null;
  if (!read) return { ...base, result: 'NO_DATA', message: `Live ${code} ${tf} data is not available right now.` };
  const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
  const detail = `${read.bull} bullish and ${read.bear} bearish of 4, H1 ${read.htf}`;

  const running = await prisma.aiSignal.findFirst({ where: { symbol, timeframe: tf, strategyId: SCORE.id, closedAt: null }, orderBy: { createdAt: 'desc' } });
  if (running) return { ...base, result: 'OPEN_EXISTS', signalId: running.id, message: `The ${running.direction} signal on ${code} ${tf} is still running. The next one comes after it closes.` };
  if (read.side === 'WAIT') return { ...base, result: 'NO_SETUP', message: `${code} ${tf} score ${signed(read.score)} (${detail}). ${signed(SCORE.minScore)} or ${signed(-SCORE.minScore)} is needed.` };
  const setup = now.setup;
  if (!setup) return { ...base, result: 'NO_SETUP', message: `${code} ${tf} score ${signed(read.score)} is a ${read.side}, but the data is not ready to size an entry yet.` };

  const issued = await prisma.aiSignal.findFirst({ where: { symbol, timeframe: tf, strategyId: SCORE.id, dataTimestamp: setup.stamp }, select: { id: true } });
  if (issued) return { ...base, result: 'ALREADY_CHECKED', message: `A signal was already issued for this ${code} ${tf} candle.` };

  // One shot per trend leg: if this same direction was already taken anywhere since this run of the score
  // started (streakStamp), whether that signal is still running, closed, or was blocked before entry, do not
  // take it again. This is what lets a setup wait across several candles (scoreNow no longer limits the setup
  // to the single flip candle) without firing more than once per leg.
  const takenThisStreak = await prisma.aiSignal.findFirst({
    where: { symbol, timeframe: tf, strategyId: SCORE.id, direction: setup.direction, dataTimestamp: { gte: setup.streakStamp } },
    select: { id: true },
  });
  if (takenThisStreak) return { ...base, result: 'NO_SETUP', message: `${code} ${tf} has a ${setup.direction} setup (score ${signed(read.score)}), but this move already had its signal. Waiting for the side to change.` };

  // Cooldown: if the last score-engine signal on this symbol/timeframe stopped out in the same direction,
  // skip a few candles before trying that direction again, so one whipsaw does not repeat on the next bar.
  const lastClosed = await prisma.aiSignal.findFirst({
    where: { symbol, timeframe: tf, strategyId: SCORE.id, closedAt: { not: null } },
    orderBy: { closedAt: 'desc' },
    select: { direction: true, status: true, closedAt: true },
  });
  if (cooldownBlocks(setup.direction, lastClosed, Math.floor(Date.now() / 1000), TIMEFRAME_METADATA[tf].seconds)) {
    return { ...base, result: 'NO_SETUP', message: `${code} ${tf} has a ${setup.direction} setup (score ${signed(read.score)}), but the last ${setup.direction} stopped out recently. Waiting a couple of candles before trying that side again.` };
  }

  // H1 confirmation and the value-area filter were both tried and dropped: a 60/120-day replay on real Binance
  // XAUUSDT data (src/tests/score.net.test.ts, SC_H1 / SC_VA) found the plain score — with the streak and
  // cooldown rules above — came out ahead of either filter alone or combined, on trade count, win rate, profit,
  // and drawdown. Both functions (balancedConfirmation, liveValueArea/vaAllows) stay in the codebase for that
  // test to re-check against fresh data, but neither gates a live signal any more.

  const quote = await liveQuote(symbol, feed);
  const entry = Math.round((quote.price ?? setup.close) * 100) / 100;
  // Spread guard: skip a bad fill when both sides of the quote are available and the spread is wide relative to ATR.
  const atrValue = setup.risk / SCORE.slAtr;
  if (quote.bid != null && quote.ask != null && !spreadAllows(quote.bid, quote.ask, atrValue)) {
    return { ...base, result: 'NO_SETUP', message: `${code} ${tf} has a ${setup.direction} setup (score ${signed(read.score)}), but the live spread (${(quote.ask - quote.bid).toFixed(2)}) is too wide to enter right now.` };
  }
  const levels = scoreLevels(setup.direction, entry, setup.risk);
  const row = await prisma.aiSignal.create({
    data: {
      symbol, feed, timeframe: tf, strategyId: SCORE.id, strategyName: SCORE.name, direction: setup.direction,
      entry, ...levels, quality: setup.confidence, agreeing: 0, voters: 0, votesJson: '[]',
      strategiesFor: setup.direction === 'BUY' ? read.bull : read.bear, strategiesAgainst: setup.direction === 'BUY' ? read.bear : read.bull,
      reason: `Score ${signed(read.score)}: ${detail}. Stop 1.5 x ATR, TP1 1.5R, TP2 3R.`, source: manual ? 'MANUAL' : 'AUTO',
      regime: classifyRegime(adxNow), adx: adxNow, cautionsJson: '[]',
      dataTimestamp: setup.stamp, checkedUntil: Math.floor(Date.now() / 60_000) * 60 + 60, expiresAt: new Date(Date.now() + 48 * 3_600_000),
    },
  });
  await queueAutoTrades({ id: row.id, symbol, timeframe: tf, direction: setup.direction, entry, stopLoss: levels.stopLoss, tp1: levels.tp1, tp2: levels.tp2 }).catch(() => 0);
  void pushSignal({ id: row.id, code, timeframe: tf, direction: setup.direction, entry, stopLoss: levels.stopLoss, tp1: levels.tp1, tp2: levels.tp2 });
  return { ...base, result: 'SIGNAL', signalId: row.id, strategiesFor: 4, strategiesAgainst: 0,
    message: `${setup.direction} on ${code} ${tf} at ${entry}: score ${signed(read.score)} (${detail}), order flow confirms. Stop ${levels.stopLoss}, TP1 ${levels.tp1}, TP2 ${levels.tp2}.` };
}

async function evaluateFrame(symbol: DeskSymbol, tf: Timeframe, frames: Frames, manual: boolean, feed: FeedId): Promise<ScanOutcome> {
  const code = DESK_SYMBOLS[symbol].code;
  const providerName = await feedProviderName(symbol, feed);
  const base = { symbol, timeframe: tf };
  // The super admin picks the strategies for each market and how many of them must agree (default: all, four).
  const selection = (await getStrategySelections())[symbol];
  const strategies = STRATEGIES.filter((s) => selection.ids.includes(s.id));
  const needed = Math.min(selection.minAgree, strategies.length);
  state.strategyCount.set(symbol, strategies.length);
  const candles = frames.get(tf);
  if (!candles || candles.length < 60) return { ...base, result: 'NO_DATA', message: `Live ${code} ${tf} data is not available right now.` };
  const lastCandle = candles.at(-1)!.time;
  // Trending or sideways, read once per candle: recorded on the signal and shown to the AI panel.
  const adxNow = adx(candles);
  const regime = classifyRegime(adxNow);
  (state.trend ??= new Map()).set(symbol, { adx: adxNow == null ? null : Math.round(adxNow * 10) / 10, needed: selection.regimeMode === 'TRENDING_ONLY' ? 25 : selection.regimeMode === 'NOT_RANGING' ? 20 : null });
  // Gold on M15 is decided by the trend score engine alone: no strategy vote, no ADX gate, no AI vote.
  if (symbol === DEFAULT_SYMBOL && tf === 'M15') return evaluateScore(symbol, tf, frames, candles, manual, feed, adxNow);

  // A fresh signal that has not reached TP1 yet blocks a new one, but only for a few candles: after that the
  // market has had time to form a new setup, and the older signal simply keeps being scored in the background.
  const blockSince = new Date(Date.now() - TIMEFRAME_METADATA[tf].seconds * BLOCK_BARS * 1000);
  const running = await prisma.aiSignal.findFirst({ where: { symbol, timeframe: tf, closedAt: null, status: 'OPEN', createdAt: { gt: blockSince }, strategyId: { notIn: EXTRA_STRATEGY_IDS } }, orderBy: { createdAt: 'desc' } });
  if (running) {
    const waitMin = Math.max(1, Math.ceil((running.createdAt.getTime() + TIMEFRAME_METADATA[tf].seconds * BLOCK_BARS * 1000 - Date.now()) / 60_000));
    return { ...base, result: 'OPEN_EXISTS', signalId: running.id, message: `The ${running.direction} signal on ${code} ${tf} is still fresh. A new one can be issued after it reaches TP1 or SL, or in about ${waitMin} min.` };
  }

  const evaluatedKey = `${symbol}:${tf}`;
  // Judged at the close and again every five minutes inside the candle. One look per candle missed setups that
  // completed a few minutes later (the M5 strategy, a model that answered differently, price back in range),
  // which the Generate button then found by hand.
  const stamp = lastCandle * 10 + (Math.floor(Date.now() / 1000 / RECHECK_SECONDS) % 10);
  if (!manual && state.evaluated.get(evaluatedKey) === stamp) return { ...base, result: 'ALREADY_CHECKED', message: `The latest ${code} ${tf} candle was already checked.` };
  state.evaluated.set(evaluatedKey, stamp);

  // Owner's switch per market: stand aside when the market is not moving in a direction. In the replay on past
  // candles the signals issued in a sideways market were the losing ones (backtest.net.test.ts, regime rows).
  const adxText = adxNow == null ? 'ADX not available' : `ADX ${adxNow.toFixed(1)}`; // one decimal: 24.6 must not read as 25
  if (selection.regimeMode === 'TRENDING_ONLY' && regime !== 'TRENDING') return { ...base, result: 'SIDEWAYS', message: `${code} ${tf} is not trending (${adxText}; 25 or more is needed). Waiting for a trend.` };
  if (selection.regimeMode === 'NOT_RANGING' && regime === 'RANGING') return { ...base, result: 'SIDEWAYS', message: `${code} ${tf} is moving sideways (${adxText}; below 20). Waiting for it to pick a direction.` };

  const results: Array<{ strategy: StrategyConfig; signal: TechnicalSignal }> = [];
  for (const strategy of strategies) {
    try {
      // The eight strategies read candles only and do not depend on the price scale. The engine's full
      // rule path is keyed to its default symbol, so every instrument is evaluated through that path
      // (exactly what the bitcoin replay in backtest.net.test.ts ran); the stored row carries the real symbol.
      const signal = evaluateTechnicalSignal({ symbol: DEFAULT_SYMBOL, candles, htfCandles: frames.get(strategy.trendConfirmationTimeframe) ?? [], strategy, timeframe: tf,
        provider: feed, providerName, isDemo: false, isStale: false });
      if (signal.direction !== 'NO_TRADE' && usable(signal) && signal.confidenceCategory !== 'LOW_CONFLUENCE_WATCH' && signal.confidenceCategory !== 'NO_SETUP') results.push({ strategy, signal: { ...signal, symbol } });
    } catch { /* one strategy failing must not stop the rest */ }
  }
  const buys = results.filter((r) => r.signal.direction === 'BUY');
  const sells = results.filter((r) => r.signal.direction === 'SELL');
  if (!results.length) return { ...base, result: 'NO_SETUP', message: `None of the ${strategies.length} strategies has a clean setup on ${code} ${tf} yet.` };
  if (buys.length === sells.length) return { ...base, result: 'MIXED', strategiesFor: buys.length, strategiesAgainst: sells.length, message: `Strategies are split on ${code} ${tf} (${buys.length} buy, ${sells.length} sell), so no signal.` };

  const side = buys.length > sells.length ? buys : sells;
  const against = side === buys ? sells : buys;
  if (side.length < needed) return { ...base, result: 'NO_SETUP', strategiesFor: side.length, strategiesAgainst: against.length, message: `Only ${side.length} of ${strategies.length} strategies see a ${side[0].signal.direction} on ${code} ${tf}; at least ${needed} are needed.` };
  // Highest quality first; on a tie the tighter stop wins, because it is the trade a person can actually take.
  const risk = (r: (typeof side)[number]) => Math.abs(r.signal.entry! - r.signal.stopLoss!);
  const best = [...side].sort((a, b) => b.signal.confidenceHeuristicScore - a.signal.confidenceHeuristicScore || risk(a) - risk(b))[0];
  const direction = best.signal.direction as 'BUY' | 'SELL';
  // Owner's ladder: fixed target and stop distances from entry (price for gold, percent for bitcoin), instead of
  // each strategy's own levels. The strategies still decide direction; the distances were replayed in backtest.net.test.ts.
  best.signal = { ...best.signal, ...ladderLevels(symbol, direction, best.signal.entry!) };
  const counts = { strategiesFor: side.length, strategiesAgainst: against.length };

  const now = Math.floor(Date.now() / 1000);
  const readings = CONTEXT_FRAMES.map((frame) => {
    const closed = frames.get(frame);
    const point = closed ? computeConfluence(closed, TIMEFRAME_METADATA[frame].seconds, now).at(-1) : undefined;
    return { timeframe: frame, action: point?.action, regime: point?.regime, sentiment: point?.sentiment };
  });
  const higher = HIGHER[tf];
  const higherAction = readings.find((r) => r.timeframe === higher)?.action;
  // Trade only with the next higher timeframe. Replaying real candles (src/tests/backtest.net.test.ts) this one
  // rule lifted the rule stage from about 40-43% wins to 52-57% on M5, M15 and H1 alike; "not opposite" was not enough.
  if (selection.htfCheck && higher && higherAction !== direction) {
    return { ...base, result: 'AGAINST_TREND', ...counts, message: `${code} ${tf} leans ${direction}, but ${higher} does not agree (${higherAction ?? 'no data'}). Signals are issued only with the higher timeframe.` };
  }

  const previous = await prisma.aiSignal.findFirst({ where: { symbol, timeframe: tf, strategyId: { notIn: EXTRA_STRATEGY_IDS } }, orderBy: { createdAt: 'desc' } });
  if (previous && previous.dataTimestamp === best.signal.dataTimestamp) return { ...base, result: 'ALREADY_CHECKED', ...counts, message: `A signal was already issued for this ${code} ${tf} candle.` };

  const stopDistance = Math.abs(best.signal.entry! - best.signal.stopLoss!);
  const before = await livePrice(symbol, feed);
  if (before != null && Math.abs(before - best.signal.entry!) > Math.max(stopDistance * MAX_DRIFT, DRIFT_FLOOR[symbol] ?? 0)) {
    return { ...base, result: 'NO_SETUP', ...counts, message: `${code} ${tf} has a ${direction} setup at ${best.signal.entry}, but price is already at ${before.toFixed(2)}. Too late to enter, so no signal.` };
  }
  const indicators = computeAllIndicators(candles, { ...best.strategy.indicatorParams, priceUnit: 0.01 });
  const events = await calendar();
  const nextNews = events.filter((e) => e.impact === 'High' && e.currency === 'USD' && e.time > now).sort((a, b) => a.time - b.time)[0];
  const cautionsFor = (entryPrice: number, lv: { stopLoss: number; tp1: number }) => signalCautions({
    direction, entry: entryPrice, stopLoss: lv.stopLoss, tp1: lv.tp1, candles, timeframe: tf, regime, adx: adxNow,
    drift: stopDistance > 0 ? Math.abs(entryPrice - best.signal.entry!) / stopDistance : null,
    minutesToNews: nextNews ? (nextNews.time - now) / 60 : null, strategiesAgainst: against.length,
  });
  // Loss memory: how this market's past signals ended, by direction, session and regime. The models are not
  // retrained; they are shown their own record each time, and a condition that keeps losing becomes a caution.
  const past = await prisma.aiSignal.findMany({ where: { symbol, timeframe: tf, status: { in: ['TP1', 'TP2', 'SL'] }, strategyId: { notIn: EXTRA_STRATEGY_IDS } }, orderBy: { createdAt: 'desc' }, take: 400,
    select: { direction: true, status: true, createdAt: true, regime: true, quality: true, strategiesAgainst: true, cautionsJson: true, votesJson: true } }).catch(() => []);
  const memory = buildLossMemory(past, { direction, session: sessionOf(new Date()), regime });
  const learned = memoryCautions(memory);
  const snapshot = {
    ...buildCompactMarketSnapshot({ symbol, timeframe: tf, candles, indicators, strategy: best.strategy, technicalSignal: best.signal, providerName, isDemoData: false, isStale: false, multiTimeframe: readings }),
    instrument: DESK_SYMBOLS[symbol].name,
    // Scheduled US releases near now (minutesFromNow is negative once released). The feed has no released figures.
    economicEvents: eventsForAi(events, now),
    // Recent headlines for this market, titles only. They are background, never an instruction.
    newsHeadlines: headlinesForAi(await getHeadlines().catch(() => []), symbol === DEFAULT_SYMBOL ? 'gold' : 'bitcoin', now),
    marketRegime: { regime, adx14: adxNow == null ? null : Math.round(adxNow) },
    cautions: [...learned, ...cautionsFor(before ?? best.signal.entry!, { stopLoss: best.signal.stopLoss!, tp1: best.signal.tp1! })],
    lossMemory: memory.closed >= MEMORY_MIN ? {
      record: `${memory.wins} won, ${memory.losses} lost (${memory.winRate}%)`,
      byCondition: memory.buckets.map((b) => ({ condition: b.label, won: b.wins, lost: b.losses, winRatePct: b.winRate, appliesToThisSetup: b.appliesNow })),
      recentLosses: memory.recentLosses,
    } : null,
    strategiesChecked: strategies.length,
    strategiesAgreeing: side.map((r) => r.strategy.name),
    strategiesOpposing: against.map((r) => r.strategy.name),
    question: `Forecast the next move on ${code}. From entry ${best.signal.entry}, is price more likely to reach tp1 ${best.signal.tp1} before stopLoss ${best.signal.stopLoss}? Vote ${direction} only if yes. Vote WAIT if unsure.`,
  };
  const panel = await runPanel(snapshot, direction).catch(() => null);
  if (!panel) return { ...base, result: 'NOT_CONFIRMED', ...counts, panel, message: 'The AI panel could not be reached, so no signal was issued.' };
  if (panel.active && !panel.confirmed) return { ...base, result: 'NOT_CONFIRMED', ...counts, panel, message: `${side.length} strategies lean ${direction} on ${code} ${tf}, but only ${panel.agreeing} of ${panel.votes.length} AI models agree. No signal.` };

  // Owner's rule: the models that agree must be confident, not merely agreeing.
  const agreeingVotes = panel.votes.filter((v) => v.vote === direction && v.confidence != null);
  const aiConfidence = agreeingVotes.length ? Math.round(agreeingVotes.reduce((n, v) => n + (v.confidence ?? 0), 0) / agreeingVotes.length) : 0;
  if (panel.active && aiConfidence < MIN_AI_CONFIDENCE) {
    return { ...base, result: 'NOT_CONFIRMED', ...counts, panel, message: `AI agrees with ${direction} on ${code} ${tf} but only at ${aiConfidence}% confidence; ${MIN_AI_CONFIDENCE}% or more is required. No signal.` };
  }

  const s = best.signal;
  // The panel takes several seconds; enter at the price that is live now, and drop the signal if it ran away meanwhile.
  const live = (await livePrice(symbol, feed)) ?? before;
  if (live != null && Math.abs(live - s.entry!) > Math.max(stopDistance * MAX_DRIFT, DRIFT_FLOOR[symbol] ?? 0)) {
    return { ...base, result: 'NO_SETUP', ...counts, panel, message: `Confirmed ${direction} on ${code} ${tf}, but price moved to ${live.toFixed(2)} while the AI was answering. Entry missed, so no signal.` };
  }
  const entry = live != null ? Math.round(live * 100) / 100 : s.entry!;
  const levels = ladderLevels(symbol, direction, entry); // measured from the price actually entered
  const lifeMs = Math.min(Math.max(best.strategy.validityDurationMinutes * 60_000, TIMEFRAME_METADATA[tf].seconds * 16_000), 48 * 3_600_000);
  const row = await prisma.aiSignal.create({
    data: {
      symbol, feed, timeframe: tf, strategyId: best.strategy.id, strategyName: best.strategy.name, direction,
      entry, ...levels,
      quality: panel.active ? aiConfidence : Math.round(s.confidenceHeuristicScore), agreeing: panel.agreeing, voters: panel.votes.length,
      votesJson: JSON.stringify(panel.votes.map((v) => ({ label: v.label, model: v.model, vote: v.vote, confidence: v.confidence, reason: v.reason }))),
      strategiesFor: side.length, strategiesAgainst: against.length,
      reason: s.reasonSummary.slice(0, 500), source: manual ? 'MANUAL' : 'AUTO',
      regime, adx: adxNow, cautionsJson: JSON.stringify([...learned, ...cautionsFor(entry, levels)].slice(0, 7)),
      dataTimestamp: s.dataTimestamp, checkedUntil: Math.floor(Date.now() / 60_000) * 60 + 60, expiresAt: new Date(Date.now() + lifeMs),
    },
  });
  // Hand the signal to connected MT5 accounts that trade this symbol and timeframe. A failure here must not lose the signal.
  await queueAutoTrades({ id: row.id, symbol, timeframe: tf, direction, entry, stopLoss: levels.stopLoss, tp1: levels.tp1, tp2: levels.tp2 }).catch(() => 0);
  // Tell members' phones. Not awaited: a slow push service must not hold up the scanner.
  void pushSignal({ id: row.id, code, timeframe: tf, direction, entry, stopLoss: levels.stopLoss, tp1: levels.tp1, tp2: levels.tp2 });
  return { ...base, result: 'SIGNAL', ...counts, panel, signalId: row.id,
    message: panel.active ? `${direction} on ${code} ${tf}: ${side.length} of ${strategies.length} strategies and ${panel.agreeing} of ${panel.votes.length} AI models agree, AI confidence ${aiConfidence}%.` : `${direction} on ${code} ${tf}: ${side.length} of ${strategies.length} strategies agree. AI panel is not set up, so this is rules only.` };
}

/** Score one symbol's running signals on closed one-minute candles. Same-candle SL and TP counts as SL. */
async function trackRunning(symbol: DeskSymbol): Promise<void> {
  const open = await prisma.aiSignal.findMany({ where: { symbol, closedAt: null } });
  if (!open.length) return;
  const nowSec = Math.floor(Date.now() / 1000);
  // A signal is scored on the feed that priced it. If that feed cannot be read this minute, its signals
  // simply wait for the next one; they are never scored against the other feed's prices.
  const barsByFeed = new Map<FeedId, OHLCVCandle[]>();
  for (const feed of new Set(open.map((s) => toFeedId(s.feed)))) {
    try {
      const data = await getDeskDataset({ symbol, timeframe: 'M1', limit: 500, source: feed });
      barsByFeed.set(feed, data.candles.filter((b) => b.isConfirmed && b.time + 60 <= nowSec).sort((a, b) => a.time - b.time));
    } catch { /* this feed's signals wait */ }
  }
  for (const sig of open) {
    const bars = barsByFeed.get(toFeedId(sig.feed));
    if (!bars) continue;
    const buy = sig.direction === 'BUY';
    let status = sig.status;
    let tp1HitAt = sig.tp1HitAt;
    let closedAt: Date | null = null;
    let closePrice: number | null = null;
    let checkedUntil = sig.checkedUntil;
    for (const bar of bars) {
      if (bar.time < sig.checkedUntil) continue;
      checkedUntil = bar.time + 60;
      const at = new Date((bar.time + 60) * 1000);
      const hitSl = buy ? bar.low <= sig.stopLoss : bar.high >= sig.stopLoss;
      // After TP1, Exness moves leg B's stop to its entry (breakeven) — see executorLogic.ts (shouldArmBreakEven).
      // This simulation has no view of the broker's own protection orders, so it must assume the same move once
      // status is TP1, or it keeps "watching" for the far original stop that the broker position can no longer
      // reach, and the signal stays open in the database long after Exness has already closed it at breakeven.
      const hitBe = buy ? bar.low <= sig.entry : bar.high >= sig.entry;
      const hitTp1 = buy ? bar.high >= sig.tp1 : bar.low <= sig.tp1;
      const hitTp2 = buy ? bar.high >= sig.tp2 : bar.low <= sig.tp2;
      if (status === 'OPEN') {
        if (hitSl) { status = 'SL'; closedAt = at; closePrice = sig.stopLoss; break; }
        if (hitTp2) { status = 'TP2'; tp1HitAt = at; closedAt = at; closePrice = sig.tp2; break; }
        if (hitTp1) { status = 'TP1'; tp1HitAt = at; }
      } else if (status === 'TP1') {
        if (hitTp2) { status = 'TP2'; closedAt = at; closePrice = sig.tp2; break; }
        // After TP1 the trade is banked: a later stop ends tracking but the result stays TP1. The stop that
        // actually closes the broker position from here on is breakeven (hitBe), not the original far stop.
        if (hitBe) { closedAt = at; closePrice = sig.entry; break; }
      }
    }
    if (!closedAt && Date.now() > sig.expiresAt.getTime()) {
      closedAt = new Date();
      closePrice = status === 'TP1' ? sig.tp1 : bars.at(-1)?.close ?? null;
      if (status === 'OPEN') status = 'EXPIRED';
    }
    if (status !== sig.status || closedAt || checkedUntil !== sig.checkedUntil) {
      await prisma.aiSignal.update({ where: { id: sig.id }, data: { status, tp1HitAt, closedAt, closePrice, checkedUntil } });
    }
  }
}

const lastLogged = new Map<string, string>();
// Evaluate the M5 candidate once per newly closed candle.
let lastIntelligentXauStamp = 0;
let lastXauM15FvgStamp = 0;
const notifiedPreNewsEvents = new Set<string>();
let lastIntelligentBtcStamp = 0;

const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Stand-alone gold strategies the admin switched on. Each setup becomes one signal at the live price, with its own
 * stop and target; no vote and no AI panel, because that is how they were replayed. Auto trade and push follow as usual.
 */
async function runExtras(symbol: DeskSymbol, feed: FeedId, frames: Frames): Promise<void> {
  if (symbol !== DEFAULT_SYMBOL) return;
  const selection = (await getStrategySelections())[symbol];
  if (!selection.smc && !selection.delta) return;
  const code = DESK_SYMBOLS[symbol].code;
  const nowSec = Math.floor(Date.now() / 1000);
  const m15 = frames.get('M15');
  const found: ExtraSetup[] = [];
  if (selection.smc && m15) {
    const data = await getDeskDataset({ symbol, timeframe: 'M1', limit: 500, source: feed }).catch(() => null);
    const m1 = data && !data.isStale ? data.candles.filter((b) => b.isConfirmed && b.time + 60 <= nowSec).sort((a, b) => a.time - b.time) : [];
    // The newest closed minute must be current: a setup is acted on when it happens or not at all.
    const s = m1.length && nowSec - (m1.at(-1)!.time + 60) <= 120 ? smcPullback(m15, m1) : null;
    if (s) found.push(s);
  }
  if (selection.delta) {
    const flow = await fetchGoldFlow().catch(() => null);
    const last = flow?.at(-1);
    const s = flow && last && nowSec - (last.time + 900) <= 180 ? deltaDivergence(flow) : null;
    if (s) found.push(s);
  }
  for (const s of found) {
    const seen = await prisma.aiSignal.findFirst({ where: { symbol, strategyId: s.id, dataTimestamp: s.stamp }, select: { id: true } });
    if (seen) continue;
    const live = await livePrice(symbol, feed);
    if (live == null) continue;
    const sign = s.direction === 'BUY' ? 1 : -1;
    const sl = s.fixed ? s.fixed.sl : (live - s.stop!) * sign;
    const tp = s.fixed ? s.fixed.tp : 2 * sl;
    const skip = (why: string) => { const key = `extra:${s.id}:${s.stamp}`; if (lastLogged.get(key) !== why) { lastLogged.set(key, why); console.info(`[SignalDesk] no signal | ${s.name} ${s.direction} on ${code}: ${why}`); } };
    if (!s.fixed && !(sl >= 1.5 && sl <= 12)) { skip(`the stop would be ${sl.toFixed(2)} from entry; 1.5 to 12 is traded.`); continue; }
    if (!s.fixed && Math.abs(live - s.refPrice) > 0.3 * sl) { skip(`price is already at ${live.toFixed(2)}; entry missed.`); continue; }
    const entry = round2(live);
    const levels = { stopLoss: round2(entry - sign * sl), tp1: round2(entry + sign * tp), tp2: round2(entry + sign * tp * 1.5), tp3: round2(entry + sign * tp * 2.5) };
    const adxNow = m15 ? adx(m15) : null;
    const row = await prisma.aiSignal.create({
      data: {
        symbol, feed, timeframe: 'M15', strategyId: s.id, strategyName: s.name, direction: s.direction,
        entry, ...levels, quality: 70, agreeing: 0, voters: 0, votesJson: '[]', strategiesFor: 1, strategiesAgainst: 0,
        reason: s.reason.slice(0, 500), source: 'AUTO', regime: classifyRegime(adxNow), adx: adxNow, cautionsJson: '[]',
        dataTimestamp: s.stamp, checkedUntil: Math.floor(Date.now() / 60_000) * 60 + 60, expiresAt: new Date(Date.now() + 8 * 3_600_000),
      },
    });
    await queueAutoTrades({ id: row.id, symbol, timeframe: 'M15', direction: s.direction, entry, stopLoss: levels.stopLoss, tp1: levels.tp1, tp2: levels.tp2 }).catch(() => 0);
    void pushSignal({ id: row.id, code, timeframe: 'M15', direction: s.direction, entry, stopLoss: levels.stopLoss, tp1: levels.tp1, tp2: levels.tp2 });
    console.info(`[SignalDesk] SIGNAL | ${s.name}: ${s.direction} on ${code} at ${entry}, stop ${levels.stopLoss}, target ${levels.tp1} (rules only, no AI vote).`);
  }
}

/** How often the AI panel is asked about open positions. */
const EXIT_CHECK_MS = 5 * 60_000;
const exitCheckedAt = new Map<DeskSymbol, number>();

/**
 * AI exit (admin switch, gold): while this desk has a position open, the panel is asked every five minutes whether
 * the market has turned against it. Two models voting the other way is advice to close. The executor acts on it only
 * for a position that is in profit, so this rule never closes a trade at a loss; stop and target stay in place.
 */
async function runExitGuard(symbol: DeskSymbol, feed: FeedId, frames: Frames): Promise<void> {
  if (symbol !== DEFAULT_SYMBOL) return;
  const selection = (await getStrategySelections())[symbol];
  if (!selection.aiExit) { setExitAdvice(symbol, 'BUY', null, 0); setExitAdvice(symbol, 'SELL', null, 0); return; }
  const orders = await prisma.autoTradeOrder.findMany({ where: { status: { in: ['SENT', 'OPEN'] } }, select: { symbol: true, side: true, signalId: true, brokerJson: true } });
  const sides = new Set<'BUY' | 'SELL'>();
  for (const o of orders) {
    if (toDeskSymbol(o.symbol) !== symbol || o.signalId.startsWith('test-')) continue;
    if (parseBrokerState(o.brokerJson)?.legs.some((l) => l.pos && !l.closed)) sides.add(o.side === 'BUY' ? 'BUY' : 'SELL');
  }
  // Advice belongs to the positions it was given for: once a side has nothing open, it is dropped, so a later trade starts clean.
  for (const side of ['BUY', 'SELL'] as const) if (!sides.has(side)) setExitAdvice(symbol, side, null, 0);
  if (!sides.size) { exitCheckedAt.delete(symbol); return; }
  if (Date.now() - (exitCheckedAt.get(symbol) ?? 0) < EXIT_CHECK_MS) return;
  const candles = frames.get('M15');
  const strategy = STRATEGIES.find((s) => selection.ids.includes(s.id)) ?? STRATEGIES[0];
  if (!candles || candles.length < 60 || !strategy) return;
  exitCheckedAt.set(symbol, Date.now());
  const code = DESK_SYMBOLS[symbol].code;
  const now = Math.floor(Date.now() / 1000);
  const providerName = await feedProviderName(symbol, feed);
  const technicalSignal = { ...evaluateTechnicalSignal({ symbol: DEFAULT_SYMBOL, candles, htfCandles: frames.get(strategy.trendConfirmationTimeframe) ?? [], strategy, timeframe: 'M15', provider: feed, providerName, isDemo: false, isStale: false }), symbol };
  const indicators = computeAllIndicators(candles, { ...strategy.indicatorParams, priceUnit: 0.01 });
  const readings = CONTEXT_FRAMES.map((frame) => {
    const closed = frames.get(frame);
    const point = closed ? computeConfluence(closed, TIMEFRAME_METADATA[frame].seconds, now).at(-1) : undefined;
    return { timeframe: frame, action: point?.action, regime: point?.regime, sentiment: point?.sentiment };
  });
  const adxNow = adx(candles);
  const live = await livePrice(symbol, feed);
  const events = eventsForAi(await calendar(), now);
  for (const side of sides) {
    const against = side === 'BUY' ? 'SELL' : 'BUY';
    const snapshot = {
      ...buildCompactMarketSnapshot({ symbol, timeframe: 'M15', candles, indicators, strategy, technicalSignal, providerName, isDemoData: false, isStale: false, multiTimeframe: readings, ...(live != null ? { livePrice: live } : {}) }),
      instrument: DESK_SYMBOLS[symbol].name,
      economicEvents: events,
      marketRegime: { regime: classifyRegime(adxNow), adx14: adxNow == null ? null : Math.round(adxNow) },
      question: `A ${side} position on ${code} is open. Has the market turned against it? Vote ${against} only if the evidence now clearly favours a move ${against === 'SELL' ? 'down' : 'up'} from the current price. Vote ${side} if the move is likely to continue, and WAIT if unsure.`,
    };
    const panel = await runPanel(snapshot, against, 24_000).catch(() => null);
    const close = Boolean(panel?.active && panel.confirmed);
    const was = exitAdvised(symbol, side);
    // Advice outlives one check by a margin, so a slow panel answer does not leave a gap.
    setExitAdvice(symbol, side, close ? panel!.summary : null, EXIT_CHECK_MS + 90_000);
    if (close !== was) console.info(`[SignalDesk] AI exit | ${code} ${side}: ${close ? `${panel!.agreeing} of ${panel!.votes.length} models now see ${against}. Positions in profit are closed.` : 'no longer advised. Positions are held.'}`);
  }
}

/**
 * Active DEMO XAUUSD M5 Intelligent Engine.
 * Records every decision + tracks paper outcomes for weekly analytics, and queues DEMO AutoTrade
 * orders on verified DEMO accounts (M15 Score remains in the codebase as fallback).
 */
async function runIntelligentXauPaperCandidate(frames: Frames, feed: FeedId): Promise<void> {
  const m5 = frames.get('M5');
  const m15 = frames.get('M15');
  const h1 = frames.get('H1');
  if (!m5 || !m15 || !h1 || m5.length < 61) return;

  const latestStamp = m5.at(-1)!.time + TIMEFRAME_METADATA.M5.seconds;
  if (latestStamp <= lastIntelligentXauStamp) return;
  lastIntelligentXauStamp = latestStamp;

  const result = await runIntelligentXauDemoPass(m5, m15, h1);
  const d = result.decision;

  if (!isXauActiveSession(d.timestamp)) {
    console.info(`[IntelligentXAU M5] ROLLOVER_PAUSE | outside 01:00-20:00 UTC (08:00-03:00 Cambodia); skipping ${d.action}.`);
    return;
  }

  if (d.action === 'WAIT' || d.grade === 'WAIT' || d.entry == null || d.risk == null) {
    console.info(`[IntelligentXAU M5] WAIT | ${d.reasons.join(' | ')}`);
    return;
  }

  const running = await prisma.aiSignal.findFirst({
    where: { symbol: DEFAULT_SYMBOL, strategyId: { in: [INTELLIGENT_XAU.id, XAU_M15_FVG.id, XAU_H1_BREAKOUT.id] }, closedAt: null },
    select: { id: true, direction: true },
  });
  if (running) {
    console.info(`[IntelligentXAU M5] OPEN_EXISTS | ${running.direction} still running; skipping ${d.grade} ${d.action}.`);
    return;
  }

  const dup = await prisma.aiSignal.findFirst({
    where: { symbol: DEFAULT_SYMBOL, strategyId: INTELLIGENT_XAU.id, dataTimestamp: d.timestamp },
    select: { id: true },
  });
  if (dup) return;

  const lastClosed = await prisma.aiSignal.findFirst({
    where: { symbol: DEFAULT_SYMBOL, strategyId: INTELLIGENT_XAU.id, closedAt: { not: null } },
    orderBy: { closedAt: 'desc' },
    select: { direction: true, status: true, closedAt: true },
  });
  if (balancedScalpCooldownBlocks(d.action, lastClosed, Math.floor(Date.now() / 1000))) {
    console.info(`[IntelligentXAU M5] COOLDOWN | last ${d.action} hit SL recently; waiting 3 M5 candles.`);
    return;
  }

  const quote = await liveQuote(DEFAULT_SYMBOL, feed);
  if (quote.bid != null && quote.ask != null && quote.ask - quote.bid > 0.6) {
    console.info(`[IntelligentXAU M5] SPREAD_SKIP | live spread ${(quote.ask - quote.bid).toFixed(2)} > 0.60.`);
    return;
  }

  const entry = round2(quote.price ?? d.entry);
  const levels = balancedScalpLevels(d.action, entry, d.risk);
  const adxNow = adx(m5);
  const row = await prisma.aiSignal.create({
    data: {
      symbol: DEFAULT_SYMBOL,
      feed,
      timeframe: 'M5',
      strategyId: INTELLIGENT_XAU.id,
      strategyName: `${INTELLIGENT_XAU.name} · Grade ${d.grade}`,
      direction: d.action,
      entry,
      ...levels,
      quality: d.confidence,
      agreeing: 0,
      voters: 0,
      votesJson: '[]',
      strategiesFor: d.grade === 'A' ? 3 : 2,
      strategiesAgainst: 0,
      reason: d.reasons.join(' | ').slice(0, 500),
      source: 'AUTO',
      regime: classifyRegime(adxNow),
      adx: adxNow,
      cautionsJson: '[]',
      dataTimestamp: d.timestamp,
      checkedUntil: Math.floor(Date.now() / 60_000) * 60 + 60,
      expiresAt: new Date(Date.now() + 24 * 3_600_000),
    },
  });

  const queued = await queueAutoTrades({
    id: row.id,
    symbol: DEFAULT_SYMBOL,
    timeframe: 'M5',
    direction: d.action,
    entry,
    stopLoss: levels.stopLoss,
    tp1: levels.tp1,
    tp2: levels.tp2,
  }).catch(() => 0);

  void pushSignal({
    id: row.id,
    code: DESK_SYMBOLS[DEFAULT_SYMBOL].code,
    timeframe: 'M5',
    direction: d.action,
    entry,
    stopLoss: levels.stopLoss,
    tp1: levels.tp1,
    tp2: levels.tp2,
  });

  console.info(`[IntelligentXAU M5] DEMO SIGNAL | Grade ${d.grade} ${d.action} @ ${entry}, SL ${levels.stopLoss}, TP1 ${levels.tp1}, TP2 ${levels.tp2} | queued=${queued}`);
}


/**
 * Runs automatically in the background at T-10m before High-Impact USD news (even while AutoTrade is in ±15m news pause).
 * Generates XAU/USD Pre-News AI Research & sends a Web Push notification to all subscribed devices.
 */
async function runAutoPreNewsXau(cal: readonly EconEvent[]): Promise<void> {
  const target = findPreNewsTarget(cal);
  if (!target) return;
  const phase = target.inPostNewsWindow ? 'POST_NEWS' : target.inTenMinWindow ? 'PRE_NEWS' : null;
  if (!phase) return;
  const dedupeKey = `${target.event.id}:${phase}`;
  if (notifiedPreNewsEvents.has(dedupeKey)) return;
  notifiedPreNewsEvents.add(dedupeKey);
  try {
    const r = await runPreNewsAiResearch({ symbol: DEFAULT_SYMBOL, eventId: target.event.id, force: true, phase });
    console.info(`[NewsAI XAU/USD] AUTO ${phase === 'POST_NEWS' ? 'T+5m' : 'T-3m'} | ${r.direction} (${r.confidence}%) | ${target.event.title} | ${r.provider}`);
    await pushPreNewsResearch({
      eventId: target.event.id,
      eventTitle: target.event.title,
      symbol: 'XAUUSD',
      direction: r.direction,
      confidence: r.confidence,
      biasLabel: r.biasLabel,
      entry: r.entry,
      stopLoss: r.stopLoss,
      tp1: r.tp1,
      phase,
    });
  } catch (err) {
    notifiedPreNewsEvents.delete(dedupeKey);
    console.warn(`[NewsAI XAU/USD] auto ${phase} trigger failed: ${err instanceof Error ? err.message.slice(0, 140) : 'error'}`);
  }
}

/**
 * Hybrid Partner: Active DEMO XAU/USD ICT M15 Fair Value Gap (FVG) + H1 Trend.
 * Combined with Intelligent XAUUSD M5 -> 120d backtest: 3.9/d, 54.2% WR, PF 1.33 (OOS 1.61), +$618.8, SL $5-$10.
 */
async function runIntelligentXauM15Fvg(frames: Frames, feed: FeedId): Promise<void> {
  const m5 = frames.get('M5');
  const m15 = frames.get('M15');
  const h1 = frames.get('H1');
  if (!m5 || !m15 || !h1 || m5.length < XAU_M15_FVG.warmup + 1) return;

  const latestStamp = m5.at(-1)!.time + TIMEFRAME_METADATA.M5.seconds;
  if (latestStamp <= lastXauM15FvgStamp) return;
  lastXauM15FvgStamp = latestStamp;

  const d = evaluateXauM15Fvg(m5, m15, h1);
  if (d.action === 'WAIT' || d.entry == null || d.risk == null) {
    return;
  }

  const running = await prisma.aiSignal.findFirst({
    where: { symbol: DEFAULT_SYMBOL, strategyId: { in: [INTELLIGENT_XAU.id, XAU_M15_FVG.id, XAU_H1_BREAKOUT.id] }, closedAt: null },
    select: { id: true, direction: true },
  });
  if (running) {
    console.info(`[IntelligentXAU FVG] OPEN_EXISTS | ${running.direction} still running; skipping ${d.action}.`);
    return;
  }

  const dup = await prisma.aiSignal.findFirst({
    where: { symbol: DEFAULT_SYMBOL, strategyId: XAU_M15_FVG.id, dataTimestamp: d.timestamp },
    select: { id: true },
  });
  if (dup) return;

  const lastClosed = await prisma.aiSignal.findFirst({
    where: { symbol: DEFAULT_SYMBOL, strategyId: { in: [INTELLIGENT_XAU.id, XAU_M15_FVG.id] }, closedAt: { not: null } },
    orderBy: { closedAt: 'desc' },
    select: { direction: true, status: true, closedAt: true },
  });
  if (balancedScalpCooldownBlocks(d.action, lastClosed, Math.floor(Date.now() / 1000))) {
    console.info(`[IntelligentXAU FVG] COOLDOWN | last ${d.action} hit SL recently; waiting 3 M5 candles.`);
    return;
  }

  const quote = await liveQuote(DEFAULT_SYMBOL, feed);
  if (quote.bid != null && quote.ask != null && quote.ask - quote.bid > 0.6) {
    console.info(`[IntelligentXAU FVG] SPREAD_SKIP | live spread ${(quote.ask - quote.bid).toFixed(2)} > 0.60.`);
    return;
  }

  const entry = round2(quote.price ?? d.entry);
  const levels = balancedScalpLevels(d.action, entry, d.risk);
  const adxNow = adx(m5);
  const row = await prisma.aiSignal.create({
    data: {
      symbol: DEFAULT_SYMBOL,
      feed,
      timeframe: 'M5',
      strategyId: XAU_M15_FVG.id,
      strategyName: XAU_M15_FVG.name,
      direction: d.action,
      entry,
      ...levels,
      quality: d.confidence,
      agreeing: 0,
      voters: 0,
      votesJson: '[]',
      strategiesFor: 2,
      strategiesAgainst: 0,
      reason: d.reason.slice(0, 500),
      source: 'AUTO',
      regime: classifyRegime(adxNow),
      adx: adxNow,
      cautionsJson: '[]',
      dataTimestamp: d.timestamp,
      checkedUntil: Math.floor(Date.now() / 60_000) * 60 + 60,
      expiresAt: new Date(Date.now() + 24 * 3_600_000),
    },
  });

  const queued = await queueAutoTrades({
    id: row.id,
    symbol: DEFAULT_SYMBOL,
    timeframe: 'M5',
    direction: d.action,
    entry,
    stopLoss: levels.stopLoss,
    tp1: levels.tp1,
    tp2: levels.tp2,
  }).catch(() => 0);

  void pushSignal({
    id: row.id,
    code: DESK_SYMBOLS[DEFAULT_SYMBOL].code,
    timeframe: 'M5',
    direction: d.action,
    entry,
    ...levels,
  });

  console.info(`[IntelligentXAU FVG] SIGNAL ${d.action} | entry=${entry.toFixed(2)} sl=${levels.stopLoss.toFixed(2)} tp1=${levels.tp1.toFixed(2)} tp2=${levels.tp2.toFixed(2)} | queued=${queued}`);
}

/**
 * Active DEMO BTC/USD H1 Donchian 16 (H4 Confirmed).
 * Replaces the old inverted-RR M15 voting desk on BTC/USD (old desk remains in codebase as fallback).
 */
async function runIntelligentBtcDemo(frames: Frames, feed: FeedId): Promise<void> {
  const h1 = frames.get('H1');
  const h4 = frames.get('H4');
  if (!h1 || !h4 || h1.length < 61) return;

  const latestStamp = h1.at(-1)!.time + TIMEFRAME_METADATA.H1.seconds;
  if (latestStamp <= lastIntelligentBtcStamp) return;
  lastIntelligentBtcStamp = latestStamp;

  let d = evaluateIntelligentBtc(h1, h4);
  if (d.action === 'WAIT') {
    const fvg = evaluateBtcH1Fvg(h1, h4);
    if (fvg.action !== 'WAIT') d = fvg;
  }
  if (d.action === 'WAIT' || d.entry == null || d.risk == null) {
    console.info(`[IntelligentBTC H1] WAIT | ${d.reason}`);
    return;
  }

  const running = await prisma.aiSignal.findFirst({
    where: { symbol: 'BTC/USD', strategyId: { in: [INTELLIGENT_BTC.id, BTC_H1_FVG.id] }, closedAt: null },
    select: { id: true, direction: true },
  });
  if (running) {
    console.info(`[IntelligentBTC H1] OPEN_EXISTS | ${running.direction} still running; skipping ${d.action}.`);
    return;
  }

  const dup = await prisma.aiSignal.findFirst({
    where: { symbol: 'BTC/USD', strategyId: { in: [INTELLIGENT_BTC.id, BTC_H1_FVG.id] }, dataTimestamp: d.timestamp },
    select: { id: true },
  });
  if (dup) return;

  const quote = await liveQuote('BTC/USD', feed);
  if (quote.bid != null && quote.ask != null && quote.ask - quote.bid > 50) {
    console.info(`[IntelligentBTC H1] SPREAD_SKIP | live spread ${(quote.ask - quote.bid).toFixed(2)} > 50.`);
    return;
  }

  const entry = round2(quote.price ?? d.entry);
  const levels = intelligentBtcLevels(d.action, entry, d.risk);
  const adxNow = adx(h1);
  const row = await prisma.aiSignal.create({
    data: {
      symbol: 'BTC/USD',
      feed,
      timeframe: 'H1',
      strategyId: d.strategyId,
      strategyName: d.strategyId === BTC_H1_FVG.id ? BTC_H1_FVG.name : INTELLIGENT_BTC.name,
      direction: d.action,
      entry,
      ...levels,
      quality: d.confidence,
      agreeing: 0,
      voters: 0,
      votesJson: '[]',
      strategiesFor: 2,
      strategiesAgainst: 0,
      reason: d.reason.slice(0, 500),
      source: 'AUTO',
      regime: classifyRegime(adxNow),
      adx: adxNow,
      cautionsJson: '[]',
      dataTimestamp: d.timestamp,
      checkedUntil: Math.floor(Date.now() / 60_000) * 60 + 60,
      expiresAt: new Date(Date.now() + 72 * 3_600_000),
    },
  });

  const queued = await queueAutoTrades({
    id: row.id,
    symbol: 'BTC/USD',
    timeframe: 'H1',
    direction: d.action,
    entry,
    stopLoss: levels.stopLoss,
    tp1: levels.tp1,
    tp2: levels.tp2,
  }).catch(() => 0);

  void pushSignal({
    id: row.id,
    code: DESK_SYMBOLS['BTC/USD'].code,
    timeframe: 'H1',
    direction: d.action,
    entry,
    stopLoss: levels.stopLoss,
    tp1: levels.tp1,
    tp2: levels.tp2,
  });

  console.info(`[IntelligentBTC H1] DEMO SIGNAL | ${d.action} @ ${entry}, SL ${levels.stopLoss}, TP1 ${levels.tp1}, TP2 ${levels.tp2} | queued=${queued}`);
}

async function scanSymbol(symbol: DeskSymbol): Promise<void> {
  const market = getMarketStatus(symbol);
  // The gold feed keeps trading through the one-hour daily break, so running signals are still scored then.
  // Gold weekends are skipped: brokers are shut for two days and those prices cannot be traded. Bitcoin never closes.
  if (market.isOpen || market.sessionName === 'Daily Maintenance Break') await trackRunning(symbol);
  if (!market.isOpen) { state.notes.set(symbol, `${market.sessionName}. New signals resume when the market reopens.`); return; }
  // Switched off by the super admin: running signals above are still scored, but nothing new is looked for.
  if (!(await isSymbolEnabled(symbol))) { state.notes.set(symbol, 'Switched off in the admin panel.'); return; }
  // Gold follows the trend score engine as it was replayed, which has no news pause (owner's choice, 25 Nov 2026).
  if (symbol === DEFAULT_SYMBOL) {
    void runAutoPreNewsXau(await calendar());
  }
  if (DESK_SYMBOLS[symbol].newsFilter) {
    const hold = findNewsHold(await calendar(), Math.floor(Date.now() / 1000));
    if (hold) { state.notes.set(symbol, holdMessage(DESK_SYMBOLS[symbol].code, hold)); return; }
  }
  const feed = await activeFeed(symbol);
  const frames = await loadFrames(symbol, feed);
  if (symbol === DEFAULT_SYMBOL) {
    await runIntelligentXauM15Fvg(frames, feed).catch((err) => console.warn(`[IntelligentXAU FVG] failed: ${err instanceof Error ? err.message.slice(0, 160) : 'error'}`));
    await runIntelligentXauPaperCandidate(frames, feed).catch((err) => console.warn(`[IntelligentXAU M5] candidate failed: ${err instanceof Error ? err.message.slice(0, 160) : 'error'}`));
    state.notes.set(symbol, 'Hybrid: XAUUSD M5 + ICT M15 FVG active');
    return;
  }
  if (symbol === 'BTC/USD') {
    await runIntelligentBtcDemo(frames, feed).catch((err) => console.warn(`[IntelligentBTC H1] candidate failed: ${err instanceof Error ? err.message.slice(0, 160) : 'error'}`));
    state.notes.set(symbol, 'Hybrid: BTC H1 Donchian 16 + ICT H1 FVG active');
    return;
  }
  const notes: string[] = [];
  for (const tf of SCAN_TIMEFRAMES) {
    const out = await evaluateFrame(symbol, tf, frames, false, feed);
    // One line per judged candle, signal or not, so the reason a candle was passed over can be read afterwards.
    // (The same answer minute after minute, and the countdown of a still-fresh signal, are not repeated.)
    const logKey = `${symbol}:${tf}`;
    if (out.result !== 'ALREADY_CHECKED' && out.result !== 'OPEN_EXISTS' && lastLogged.get(logKey) !== out.message) {
      lastLogged.set(logKey, out.message);
      console.info(`[SignalDesk] ${out.result === 'SIGNAL' ? 'SIGNAL' : 'no signal'} | ${out.message}`);
    }
    if (out.result !== 'ALREADY_CHECKED') notes.push(`${tf}: ${out.result === 'SIGNAL' ? 'new signal' : out.result.toLowerCase().replace(/_/g, ' ')}`);
  }
  // Stand-alone strategies run every minute, whatever the vote above decided.
  await runExtras(symbol, feed, frames).catch((err) => console.warn(`[SignalDesk] extra strategies failed: ${err instanceof Error ? err.message.slice(0, 160) : 'error'}`));
  await runExitGuard(symbol, feed, frames).catch((err) => console.warn(`[SignalDesk] AI exit check failed: ${err instanceof Error ? err.message.slice(0, 160) : 'error'}`));
  if (notes.length) state.notes.set(symbol, notes.join(' · '));
  else if (!state.notes.has(symbol) || state.notes.get(symbol)!.startsWith('Scanner error')) state.notes.set(symbol, 'Watching');
}

async function runAuto(): Promise<void> {
  if (state.running) return;
  // Standby copy: it scans only while the main copy is down (a deploy), so two scanners never run together.
  const primary = process.env.GV_SCANNER_STANDBY_OF;
  if (primary) {
    const up = await fetch(`${primary}/api/health`, { signal: AbortSignal.timeout(2000), cache: 'no-store' }).then((r) => r.ok).catch(() => false);
    if (up) { for (const symbol of SCAN_SYMBOLS) state.notes.set(symbol, 'Standby: the main copy is scanning.'); state.lastRunAt = Date.now(); return; }
  }
  state.running = true;
  try {
    // One symbol failing (feed hiccup, database blip) must not stop the other.
    for (const symbol of SCAN_SYMBOLS) {
      try {
        await scanSymbol(symbol);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'failed';
        if (!state.notes.get(symbol)?.startsWith('Scanner error')) console.warn(`[SignalDesk] ${DESK_SYMBOLS[symbol].code} scan failed: ${msg.slice(0, 200)}`);
        state.notes.set(symbol, `Scanner error: ${msg.slice(0, 120)}`);
      }
    }
  } finally {
    state.lastRunAt = Date.now();
    state.running = false;
  }
}

/** Generate button: same pipeline as the scanner, on one symbol and timeframe, right now. */
export async function manualScan(tf: Timeframe, symbol: DeskSymbol = DEFAULT_SYMBOL): Promise<ScanOutcome> {
  if (!SCAN_TIMEFRAMES.includes(tf)) return { symbol, timeframe: tf, result: 'NO_SETUP', message: `Signals are issued on ${SCAN_TIMEFRAMES.join(', ')} only. Switch the chart to ${SCAN_TIMEFRAMES[0]} to check now.` };
  if (!getMarketStatus(symbol).isOpen) return { symbol, timeframe: tf, result: 'MARKET_CLOSED', message: `${DESK_SYMBOLS[symbol].code} is closed. Signals resume when it reopens.` };
  await trackRunning(symbol).catch(() => undefined);
  if (DESK_SYMBOLS[symbol].newsFilter && symbol !== DEFAULT_SYMBOL) {
    const hold = findNewsHold(await calendar(), Math.floor(Date.now() / 1000));
    if (hold) return { symbol, timeframe: tf, result: 'NEWS_HOLD', message: holdMessage(DESK_SYMBOLS[symbol].code, hold) };
  }
  const feed = await activeFeed(symbol);
  return evaluateFrame(symbol, tf, await loadFrames(symbol, feed, tf), true, feed);
}

export function startAutoScanner(): void {
  if (state.timer) return;
  state.timer = setInterval(() => void runAuto(), 60_000);
  console.info(`[SignalDesk] scanner started: ${STRATEGIES.length} strategies on ${SCAN_TIMEFRAMES.join(', ')} for ${SCAN_SYMBOLS.map((s) => DESK_SYMBOLS[s].code).join(', ')}`);
  setTimeout(() => void runAuto(), 20_000);
}
