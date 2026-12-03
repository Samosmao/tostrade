import {
  balancedScalpCooldownBlocks,
  calculateSmallAccountLot,
  isDuplicateScalpStamp,
  type RiskLotResult,
} from './balancedScalpM5';
import type { IntelligentDecision } from './intelligentXauEngine';

/**
 * HARD DEMO-ONLY EXECUTION GUARD.
 *
 * Non-negotiable safety rules:
 * 1. Only accounts explicitly marked `accountMode === 'DEMO'` and `liveExecutionEnabled !== true` may execute.
 * 2. All REAL / LIVE accounts are HARD-BLOCKED with zero exceptions.
 * 3. Never switches account types automatically.
 */
export interface BrokerAccountDescriptor {
  id: string;
  accountNumber: string;
  serverName: string;
  accountMode: string;
  liveExecutionEnabled: boolean;
  balance: number;
  contractSize?: number;
  volumeMin?: number;
  volumeStep?: number;
  volumeMax?: number;
}

export type DemoGateResult =
  | { allowed: true; accountId: string; accountNumber: string }
  | { allowed: false; blocked: true; code: 'NOT_DEMO_ACCOUNT' | 'LIVE_EXECUTION_FLAGGED' | 'LIVE_SERVER_NAME'; reason: string };

const LIVE_SERVER_RE = /(real|live)/i;

/** Explicitly verifies the broker account is DEMO and hard-blocks every REAL/LIVE account. */
export function assertDemoAccountOnly(account: BrokerAccountDescriptor | null | undefined): DemoGateResult {
  if (!account) {
    return { allowed: false, blocked: true, code: 'NOT_DEMO_ACCOUNT', reason: 'No broker account provided; demo execution blocked.' };
  }
  const mode = String(account.accountMode || '').trim().toUpperCase();
  if (mode !== 'DEMO') {
    return {
      allowed: false,
      blocked: true,
      code: 'NOT_DEMO_ACCOUNT',
      reason: `HARD BLOCK: Account ${account.accountNumber} is ${mode || 'UNKNOWN'}, not DEMO. Real/Live execution is forbidden.`,
    };
  }
  if (account.liveExecutionEnabled === true) {
    return {
      allowed: false,
      blocked: true,
      code: 'LIVE_EXECUTION_FLAGGED',
      reason: `HARD BLOCK: Account ${account.accountNumber} has liveExecutionEnabled=true. Refusing execution.`,
    };
  }
  if (LIVE_SERVER_RE.test(account.serverName || '')) {
    return {
      allowed: false,
      blocked: true,
      code: 'LIVE_SERVER_NAME',
      reason: `HARD BLOCK: Server "${account.serverName}" looks like a LIVE/REAL server. Refusing execution.`,
    };
  }
  return { allowed: true, accountId: account.id, accountNumber: account.accountNumber };
}

export interface DemoExecutionPlanInput {
  account: BrokerAccountDescriptor;
  decision: IntelligentDecision;
  riskPct?: number;
  openPositionsOnSymbol: number;
  maxOpenPositions?: number;
  lastIssuedStamp: number | null;
  lastClosedSignal: { direction: string; status: string; closedAt: Date | null } | null;
  nowSeconds: number;
}

export type DemoExecutionPlan =
  | {
      execute: true;
      accountId: string;
      accountNumber: string;
      direction: 'BUY' | 'SELL';
      grade: 'A' | 'B';
      entry: number;
      stopLoss: number;
      tp1: number;
      tp2: number;
      totalLots: number;
      lotsA: number;
      lotsB: number;
      riskMoney: number;
      actualRiskPct: number;
      partialTpBreakEven: boolean;
    }
  | {
      execute: false;
      reason: string;
      blockedByDemoGuard?: boolean;
      sizing?: RiskLotResult;
    };

/**
 * Full Trade Management & Demo-Only Execution Planner:
 * - Enforces hard DEMO-only block.
 * - Prevents duplicate signals, cooldown violations, and excessive open exposure.
 * - Computes risk-based lot size (default 0.5%, max 1.0%) and skips if min lot exceeds risk.
 * - Plans partial TP (Leg A at 1.2R) + Break-Even runner (Leg B at 3.0R).
 */
export function planDemoExecution(input: DemoExecutionPlanInput): DemoExecutionPlan {
  const gate = assertDemoAccountOnly(input.account);
  if (!gate.allowed) {
    return { execute: false, reason: gate.reason, blockedByDemoGuard: true };
  }

  const { decision } = input;
  if (decision.action === 'WAIT' || decision.grade === 'WAIT' || decision.entry == null || decision.stopLoss == null || decision.tp1 == null || decision.tp2 == null || decision.risk == null) {
    return { execute: false, reason: decision.reasons[0] ?? 'WAIT decision: no entry.' };
  }

  const maxOpen = input.maxOpenPositions ?? 1;
  if (input.openPositionsOnSymbol >= maxOpen) {
    return { execute: false, reason: `Exposure limit reached: ${input.openPositionsOnSymbol}/${maxOpen} open position(s) on ${decision.symbol}.` };
  }

  if (isDuplicateScalpStamp(decision.timestamp, input.lastIssuedStamp)) {
    return { execute: false, reason: `Duplicate signal prevented for M5 timestamp ${decision.timestamp}.` };
  }

  if (balancedScalpCooldownBlocks(decision.action, input.lastClosedSignal, input.nowSeconds)) {
    return { execute: false, reason: `Cooldown active: last ${decision.action} stopped out within 3 M5 candles.` };
  }

  const sizing = calculateSmallAccountLot({
    balance: input.account.balance,
    riskPct: input.riskPct ?? 0.5,
    slDistance: decision.risk,
    contractSize: input.account.contractSize ?? 100,
    volumeMin: input.account.volumeMin ?? 0.01,
    volumeStep: input.account.volumeStep ?? 0.01,
    volumeMax: input.account.volumeMax ?? 5,
  });

  if (!sizing.ok) {
    return { execute: false, reason: sizing.reason, sizing };
  }

  return {
    execute: true,
    accountId: gate.accountId,
    accountNumber: gate.accountNumber,
    direction: decision.action,
    grade: decision.grade,
    entry: decision.entry,
    stopLoss: decision.stopLoss,
    tp1: decision.tp1,
    tp2: decision.tp2,
    totalLots: sizing.totalLots,
    lotsA: sizing.lotsA,
    lotsB: sizing.lotsB,
    riskMoney: sizing.riskMoney,
    actualRiskPct: sizing.actualRiskPct,
    partialTpBreakEven: sizing.lotsB > 0,
  };
}
