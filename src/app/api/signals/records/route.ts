import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db/prisma';
import { getEnabledSymbols } from '@/lib/market/enabledSymbols';
import { DESK_SYMBOL_IDS, DESK_SYMBOLS, toDeskSymbol, type DeskSymbol } from '@/lib/market/symbols';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { checkRateLimit, getClientIp } from '@/lib/security/rateLimit';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';
import { manualScan, scannerStatus } from '@/lib/signals/autoScanner';
import { buildLossMemory } from '@/lib/signals/lossMemory';
import { modelStats } from '@/lib/signals/modelStats';
import type { SignalFeed, SignalRow, SignalStats, TimeframeStats } from '@/lib/signals/feedTypes';
import { TimeframeSchema, type Timeframe } from '@/types/market';

export const maxDuration = 60;

type Row = Awaited<ReturnType<typeof prisma.aiSignal.findMany>>[number];

function toRow(r: Row): SignalRow {
  let votes: SignalRow['votes'] = [];
  try { votes = JSON.parse(r.votesJson) as SignalRow['votes']; } catch { /* keep empty */ }
  let cautions: string[] = [];
  try { const parsed = JSON.parse(r.cautionsJson) as unknown; if (Array.isArray(parsed)) cautions = parsed.filter((c): c is string => typeof c === 'string').slice(0, 8); } catch { /* keep empty */ }
  const regime = r.regime === 'TRENDING' || r.regime === 'RANGING' || r.regime === 'MIXED' ? r.regime : null;
  return {
    id: r.id, symbol: toDeskSymbol(r.symbol), feed: r.feed === 'exness' ? 'exness' : 'binance', timeframe: r.timeframe as Timeframe, strategyName: r.strategyName, direction: r.direction as 'BUY' | 'SELL',
    entry: r.entry, stopLoss: r.stopLoss, tp1: r.tp1, tp2: r.tp2, tp3: r.tp3, quality: r.quality, agreeing: r.agreeing, voters: r.voters, votes,
    strategiesFor: r.strategiesFor, strategiesAgainst: r.strategiesAgainst, regime, adx: r.adx, cautions, reason: r.reason, source: r.source,
    status: r.status as SignalRow['status'], running: r.closedAt === null, createdAt: r.createdAt.getTime(), closedAt: r.closedAt?.getTime() ?? null, expiresAt: r.expiresAt.getTime(),
  };
}

const rate = (wins: number, losses: number) => (wins + losses ? Math.round((wins / (wins + losses)) * 100) : null);

export async function GET(req: NextRequest) {
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Sign in to see signals.' }, { status: 401 });

  // A market the super admin switched off is left out entirely: no rows, no stats, no scanner line.
  const enabled = await getEnabledSymbols();
  const [recent, grouped, runningBySymbol, closed] = await Promise.all([
    // The newest signals of each market, so a busy market (bitcoin never closes) cannot push the other off the list.
    Promise.all(enabled.map((symbol) => prisma.aiSignal.findMany({ where: { symbol }, orderBy: { createdAt: 'desc' }, take: 80 }))),
    prisma.aiSignal.groupBy({ by: ['symbol', 'timeframe', 'status'], _count: { _all: true } }),
    prisma.aiSignal.groupBy({ by: ['symbol'], where: { closedAt: null }, _count: { _all: true } }),
    // Votes of every decided signal, newest first, for the per-model record.
    prisma.aiSignal.findMany({ where: { status: { in: ['TP1', 'TP2', 'SL'] } }, orderBy: { createdAt: 'desc' }, take: 3000, select: { symbol: true, direction: true, status: true, votesJson: true, createdAt: true, regime: true, quality: true, strategiesAgainst: true, cautionsJson: true } }),
  ]);
  const rows = recent.flat().sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const groups = grouped.map((x) => ({ symbol: toDeskSymbol(x.symbol), timeframe: x.timeframe, status: x.status, n: x._count._all }));
  const runningOf = (symbols: DeskSymbol[]) => runningBySymbol.filter((x) => symbols.includes(toDeskSymbol(x.symbol))).reduce((n, x) => n + x._count._all, 0);

  // Wins are TP1 and TP2; expired signals count on neither side.
  const summarize = (symbols: DeskSymbol[]): { stats: SignalStats; byTimeframe: TimeframeStats[] } => {
    const mine = groups.filter((x) => symbols.includes(x.symbol));
    const count = (status: string, tf?: string) => mine.filter((x) => x.status === status && (!tf || x.timeframe === tf)).reduce((n, x) => n + x.n, 0);
    const tp1 = count('TP1');
    const tp2 = count('TP2');
    const losses = count('SL');
    const frames = [...new Set(mine.map((x) => x.timeframe))];
    return {
      stats: { total: mine.reduce((n, x) => n + x.n, 0), running: runningOf(symbols), wins: tp1 + tp2, losses, expired: count('EXPIRED'), tp1, tp2, winRate: rate(tp1 + tp2, losses) },
      byTimeframe: frames.map((tf) => { const w = count('TP1', tf) + count('TP2', tf); const l = count('SL', tf); return { timeframe: tf, wins: w, losses: l, winRate: rate(w, l) }; }),
    };
  };
  const all = summarize(enabled);
  const votesOf = (symbols: DeskSymbol[]) => modelStats(closed.filter((r) => symbols.includes(toDeskSymbol(r.symbol))));
  const scanner = scannerStatus();
  const feed: SignalFeed = {
    signals: rows.map(toRow),
    stats: all.stats,
    byTimeframe: all.byTimeframe,
    byModel: votesOf(enabled),
    bySymbol: enabled.map((symbol) => ({ symbol, code: DESK_SYMBOLS[symbol].code, ...summarize([symbol]), byModel: votesOf([symbol]), memory: buildLossMemory(closed.filter((r) => toDeskSymbol(r.symbol) === symbol)) })),
    scanner: { ...scanner, symbols: scanner.symbols.filter((s) => enabled.includes(s.symbol)), note: scanner.symbols.filter((s) => enabled.includes(s.symbol)).map((s) => `${s.code}: ${s.note}`).join(' | ') },
    markets: DESK_SYMBOL_IDS.map((symbol) => ({ symbol, code: DESK_SYMBOLS[symbol].code, enabled: enabled.includes(symbol) })),
  };
  return NextResponse.json(feed);
}

const GenerateSchema = z.object({ timeframe: TimeframeSchema.default('M15'), symbol: z.enum(['XAU/USD', 'BTC/USD']).default('XAU/USD') });

/** Generate button: all strategies plus the AI panel on one symbol and timeframe, recorded like any other signal. */
export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) return NextResponse.json({ error: 'CSRF origin verification failed.' }, { status: 403 });
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Sign in to generate signals.' }, { status: 401 });
  // Signals are shared by every member, and each manual check spends the shared AI quota, so only admins may trigger one.
  if (actor.user.role !== 'SUPER_ADMIN' && actor.user.role !== 'ADMIN') return NextResponse.json({ error: 'Only an admin can run a manual check. The scanner posts signals for everyone automatically.' }, { status: 403 });
  const rl = checkRateLimit(getClientIp(req), 'AI_ANALYSIS');
  if (!rl.allowed) return NextResponse.json({ error: 'Too many requests. Wait a moment and try again.' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } });
  const body = await parseSafeJsonBody(req, 4096);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
  const parsed = GenerateSchema.safeParse(body.data);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid market or timeframe.' }, { status: 400 });
  if (parsed.data.timeframe === 'W1') return NextResponse.json({ error: 'Pick a timeframe from M5 to D1.' }, { status: 400 });
  if (!(await getEnabledSymbols()).includes(parsed.data.symbol)) return NextResponse.json({ error: `${DESK_SYMBOLS[parsed.data.symbol].code} is switched off in the admin panel.` }, { status: 409 });

  try {
    const outcome = await manualScan(parsed.data.timeframe, parsed.data.symbol);
    const row = outcome.signalId ? await prisma.aiSignal.findUnique({ where: { id: outcome.signalId } }) : null;
    return NextResponse.json({ outcome, signal: row ? toRow(row) : null });
  } catch (err) {
    return NextResponse.json({ error: 'Could not generate a signal.', message: err instanceof Error ? err.message.slice(0, 200) : undefined }, { status: 503 });
  }
}
