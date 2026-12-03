import { prisma } from '@/lib/db/prisma';
import { appendDecisionRecord, toDecisionLogRecord, type DecisionLogRecord } from './decisionAnalytics';
import { assertDemoAccountOnly, planDemoExecution, type BrokerAccountDescriptor, type DemoExecutionPlan } from './demoGuard';
import { evaluateIntelligentXau, INTELLIGENT_XAU, type IntelligentDecision } from './intelligentXauEngine';
import { loadPaperState, savePaperState, stepPaperTracker, type OpenPaperTrade } from './paperTracker';
import type { OHLCVCandle } from '@/types/market';

/**
 * Isolated Demo-Only Runner + Paper Outcome Tracker for Intelligent XAUUSD M5 Candidate.
 *
 * Safety guarantees:
 * - Never touches live M15 Score (`scoreEngine.ts`) or any REAL/LIVE account.
 * - Queries ONLY `accountMode = 'DEMO'` accounts with `liveExecutionEnabled = false`.
 * - Records every DECISION (BUY, SELL, WAIT) and every closed paper OUTCOME (TP2, TP1_BE, SL, EXPIRED)
 *   into the append-only analytics log for complete Weekly Performance Reports.
 */
const lastStampByAccount = new Map<string, number>();

export interface DemoPassResult {
  decision: IntelligentDecision;
  demoAccountsChecked: number;
  plans: Array<{ accountNumber: string; plan: DemoExecutionPlan }>;
  paper: {
    openPaper: OpenPaperTrade | null;
    openedNew: boolean;
    closedOutcome: DecisionLogRecord | null;
  };
}

export async function runIntelligentXauDemoPass(
  m5: readonly OHLCVCandle[],
  m15: readonly OHLCVCandle[],
  h1: readonly OHLCVCandle[],
  logPath?: string,
  paperStatePath?: string,
): Promise<DemoPassResult> {
  const decision = evaluateIntelligentXau(m5, m15, h1);

  // 1. Log DECISION (including WAIT)
  try {
    appendDecisionRecord(toDecisionLogRecord(decision), logPath);
  } catch {
    /* analytics logging must never crash the scanner */
  }

  // 2. Step persistent Paper Outcome Tracker (scores open paper trade & logs OUTCOME when closed)
  let paperResult: DemoPassResult['paper'] = { openPaper: null, openedNew: false, closedOutcome: null };
  try {
    const prev = loadPaperState(paperStatePath);
    const stepped = stepPaperTracker(prev, m5, decision);
    savePaperState(stepped.state, paperStatePath);
    if (stepped.closedOutcome) {
      appendDecisionRecord(stepped.closedOutcome, logPath);
      console.info(
        `[IntelligentXAU M5] PAPER OUTCOME | ${stepped.closedOutcome.grade} ${stepped.closedOutcome.action} -> ${stepped.closedOutcome.outcome} (${stepped.closedOutcome.pnlUsd! >= 0 ? '+' : ''}$${stepped.closedOutcome.pnlUsd!.toFixed(2)}, ${stepped.closedOutcome.rMultiple}R)`,
      );
    }
    paperResult = {
      openPaper: stepped.state.openPaper,
      openedNew: stepped.openedNew,
      closedOutcome: stepped.closedOutcome,
    };
  } catch {
    /* paper tracker failure must never crash the scanner */
  }

  // 3. Strictly evaluate DEMO accounts only (REAL/LIVE excluded AND hard-blocked)
  const demoRows = await prisma.tradingAccount.findMany({
    where: { accountMode: 'DEMO', liveExecutionEnabled: false },
    select: {
      id: true,
      accountNumber: true,
      serverName: true,
      accountMode: true,
      liveExecutionEnabled: true,
      balance: true,
      contractSize: true,
      volumeMin: true,
      volumeStep: true,
      volumeMax: true,
    },
  });

  const nowSeconds = Math.floor(Date.now() / 1000);
  const plans: Array<{ accountNumber: string; plan: DemoExecutionPlan }> = [];

  for (const row of demoRows) {
    const account: BrokerAccountDescriptor = {
      id: row.id,
      accountNumber: row.accountNumber,
      serverName: row.serverName,
      accountMode: row.accountMode,
      liveExecutionEnabled: row.liveExecutionEnabled,
      balance: row.balance,
      contractSize: row.contractSize,
      volumeMin: row.volumeMin,
      volumeStep: row.volumeStep,
      volumeMax: row.volumeMax,
    };

    const gate = assertDemoAccountOnly(account);
    if (!gate.allowed) {
      plans.push({ accountNumber: row.accountNumber, plan: { execute: false, reason: gate.reason, blockedByDemoGuard: true } });
      continue;
    }

    const [openCount, lastClosed] = await Promise.all([
      prisma.autoTradeOrder.count({ where: { accountId: row.id, symbol: 'XAU/USD', status: { in: ['QUEUED', 'SENT', 'OPEN'] } } }),
      prisma.aiSignal.findFirst({
        where: { symbol: 'XAU/USD', strategyId: INTELLIGENT_XAU.id, closedAt: { not: null } },
        orderBy: { closedAt: 'desc' },
        select: { direction: true, status: true, closedAt: true },
      }),
    ]);

    const plan = planDemoExecution({
      account,
      decision,
      riskPct: 0.5,
      openPositionsOnSymbol: openCount,
      maxOpenPositions: 1,
      lastIssuedStamp: lastStampByAccount.get(row.id) ?? null,
      lastClosedSignal: lastClosed,
      nowSeconds,
    });

    if (plan.execute) {
      lastStampByAccount.set(row.id, decision.timestamp);
    }
    plans.push({ accountNumber: row.accountNumber, plan });
  }

  return { decision, demoAccountsChecked: demoRows.length, plans, paper: paperResult };
}
