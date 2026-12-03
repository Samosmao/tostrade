import fs from 'node:fs';
import path from 'node:path';
import type { AdaptiveSetup, H1Regime, IntelligentDecision, M15StructureTag } from './intelligentXauEngine';
import type { ScalpGrade } from './balancedScalpM5';

/**
 * Learning & Analytics Logger for Intelligent XAUUSD Demo Candidate.
 *
 * Records EVERY decision (BUY, SELL, and WAIT) plus closed trade outcomes in append-only JSONL.
 * Generates weekly performance reports by setup, grade, H1 condition, and M15 structure.
 *
 * IMPORTANT: Read-only analytics only — NEVER automatically modifies strategy parameters.
 * Any parameter adjustment must go through a separate historical backtest and validation first.
 */
export const DEFAULT_DECISION_LOG_PATH = path.join(process.cwd(), '.data', 'intelligent-xau-decisions.jsonl');

export interface DecisionLogRecord {
  kind: 'DECISION' | 'OUTCOME';
  recordedAt: string;
  timestamp: number;
  symbol: 'XAU/USD';
  action: 'BUY' | 'SELL' | 'WAIT';
  grade: ScalpGrade;
  setupType: AdaptiveSetup;
  h1Regime: H1Regime;
  h1Exhausted: boolean;
  m15Structure: M15StructureTag;
  reasons: string[];
  entry: number | null;
  stopLoss: number | null;
  tp1: number | null;
  tp2: number | null;
  risk: number | null;
  /** Filled on OUTCOME records once a paper/demo trade closes. */
  outcome?: 'TP2' | 'TP1_BE' | 'SL' | 'EXPIRED';
  pnlUsd?: number;
  rMultiple?: number;
}

export function toDecisionLogRecord(d: IntelligentDecision): DecisionLogRecord {
  return {
    kind: 'DECISION',
    recordedAt: new Date().toISOString(),
    timestamp: d.timestamp,
    symbol: d.symbol,
    action: d.action,
    grade: d.grade,
    setupType: d.setupType,
    h1Regime: d.h1.regime,
    h1Exhausted: d.h1.exhausted,
    m15Structure: d.m15?.structure ?? 'NEUTRAL',
    reasons: d.reasons,
    entry: d.entry,
    stopLoss: d.stopLoss,
    tp1: d.tp1,
    tp2: d.tp2,
    risk: d.risk,
  };
}

export function appendDecisionRecord(record: DecisionLogRecord, filePath: string = DEFAULT_DECISION_LOG_PATH): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.appendFileSync(filePath, `${JSON.stringify(record)}\n`, 'utf8');
}

export function readDecisionRecords(filePath: string = DEFAULT_DECISION_LOG_PATH): DecisionLogRecord[] {
  if (!fs.existsSync(filePath)) return [];
  const lines = fs.readFileSync(filePath, 'utf8').split('\n').filter(Boolean);
  const out: DecisionLogRecord[] = [];
  for (const line of lines) {
    try {
      out.push(JSON.parse(line) as DecisionLogRecord);
    } catch {
      /* skip malformed line */
    }
  }
  return out;
}

export interface BucketStats {
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  profitFactor: number;
  netPnlUsd: number;
  avgR: number;
}

export interface WeeklyAnalyticsReport {
  periodStart: string;
  periodEnd: string;
  totalDecisions: number;
  buySignals: number;
  sellSignals: number;
  waitDecisions: number;
  topWaitReasons: Array<{ reason: string; count: number }>;
  overall: BucketStats;
  maxConsecutiveLosses: number;
  bySetup: Record<string, BucketStats>;
  byGrade: Record<string, BucketStats>;
  byH1Regime: Record<string, BucketStats>;
  byM15Structure: Record<string, BucketStats>;
  notes: string[];
}

function summarizeBucket(outcomes: readonly DecisionLogRecord[]): BucketStats {
  const trades = outcomes.length;
  let wins = 0;
  let losses = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let net = 0;
  let rSum = 0;
  for (const o of outcomes) {
    const p = o.pnlUsd ?? 0;
    net += p;
    rSum += o.rMultiple ?? 0;
    if (p > 0) {
      wins++;
      grossWin += p;
    } else {
      losses++;
      grossLoss += Math.abs(p);
    }
  }
  return {
    trades,
    wins,
    losses,
    winRatePct: trades ? Math.round((wins / trades) * 1000) / 10 : 0,
    profitFactor: grossLoss > 0 ? Math.round((grossWin / grossLoss) * 100) / 100 : grossWin > 0 ? 99 : 0,
    netPnlUsd: Math.round(net * 100) / 100,
    avgR: trades ? Math.round((rSum / trades) * 1000) / 1000 : 0,
  };
}

/** Build a read-only weekly performance report from recorded decisions and trade outcomes. */
export function buildWeeklyAnalyticsReport(
  records: readonly DecisionLogRecord[],
  nowMs: number = Date.now(),
  days = 7,
): WeeklyAnalyticsReport {
  const cutoffMs = nowMs - days * 86_400_000;
  const scoped = records.filter((r) => Date.parse(r.recordedAt) >= cutoffMs);
  const decisions = scoped.filter((r) => r.kind === 'DECISION');
  const outcomes = scoped.filter((r) => r.kind === 'OUTCOME');

  const buySignals = decisions.filter((d) => d.action === 'BUY').length;
  const sellSignals = decisions.filter((d) => d.action === 'SELL').length;
  const waitList = decisions.filter((d) => d.action === 'WAIT');

  const waitMap = new Map<string, number>();
  for (const w of waitList) {
    const key = (w.reasons[0] ?? 'Unspecified WAIT').split('(')[0]!.trim();
    waitMap.set(key, (waitMap.get(key) ?? 0) + 1);
  }
  const topWaitReasons = [...waitMap.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([reason, count]) => ({ reason, count }));

  let curSL = 0;
  let maxConsecutiveLosses = 0;
  for (const o of outcomes) {
    if ((o.pnlUsd ?? 0) <= 0) {
      curSL++;
      if (curSL > maxConsecutiveLosses) maxConsecutiveLosses = curSL;
    } else {
      curSL = 0;
    }
  }

  const groupBy = (keyFn: (r: DecisionLogRecord) => string): Record<string, BucketStats> => {
    const map = new Map<string, DecisionLogRecord[]>();
    for (const o of outcomes) {
      const k = keyFn(o);
      const arr = map.get(k) ?? [];
      arr.push(o);
      map.set(k, arr);
    }
    return Object.fromEntries([...map.entries()].map(([k, arr]) => [k, summarizeBucket(arr)]));
  };

  const overall = summarizeBucket(outcomes);
  const notes: string[] = [];
  if (outcomes.length < 20) notes.push('Sample size < 20 closed trades: continue collecting Demo/Paper data before drawing conclusions.');
  if (overall.trades >= 20 && overall.profitFactor < 1.1) notes.push('Weekly PF < 1.10: review losing setup buckets and run a separate historical backtest before any adjustment.');
  notes.push('Parameters are locked: no automatic parameter mutation is performed.');

  return {
    periodStart: new Date(cutoffMs).toISOString(),
    periodEnd: new Date(nowMs).toISOString(),
    totalDecisions: decisions.length,
    buySignals,
    sellSignals,
    waitDecisions: waitList.length,
    topWaitReasons,
    overall,
    maxConsecutiveLosses,
    bySetup: groupBy((r) => r.setupType),
    byGrade: groupBy((r) => r.grade),
    byH1Regime: groupBy((r) => r.h1Regime),
    byM15Structure: groupBy((r) => r.m15Structure),
    notes,
  };
}
