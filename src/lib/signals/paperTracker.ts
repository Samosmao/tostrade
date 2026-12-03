import fs from 'node:fs';
import path from 'node:path';
import type { OHLCVCandle } from '@/types/market';
import type { DecisionLogRecord } from './decisionAnalytics';
import {
  INTELLIGENT_XAU,
  type AdaptiveSetup,
  type H1Regime,
  type IntelligentDecision,
  type M15StructureTag,
} from './intelligentXauEngine';

/**
 * Persistent Paper Outcome Tracker for Intelligent XAUUSD M5 Candidate.
 *
 * Simulates 0.01-lot execution (50% Leg A at TP1 1.2R + 50% Leg B moved to Break-Even -> TP2 3.0R)
 * with realistic $0.35 round-trip execution cost (spread + slippage + commission) on closed M5 candles.
 * Never touches real broker orders or live strategies; writes OUTCOME rows for Weekly Analytics.
 */
export const DEFAULT_PAPER_STATE_PATH = path.join(process.cwd(), '.data', 'intelligent-xau-paper-state.json');
export const PAPER_EXEC_COST_USD = 0.35; // 0.01 lot reference: $0.25 spread + $0.10 slippage/commission

export interface OpenPaperTrade {
  timestamp: number;
  openedAt: string;
  direction: 'BUY' | 'SELL';
  grade: 'A' | 'B';
  setupType: AdaptiveSetup;
  h1Regime: H1Regime;
  h1Exhausted: boolean;
  m15Structure: M15StructureTag;
  reasons: string[];
  entry: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  risk: number;
  tp1Hit: boolean;
  lastCheckedBarTime: number;
}

export interface PaperTrackerState {
  openPaper: OpenPaperTrade | null;
  lastClosed: { direction: 'BUY' | 'SELL'; status: 'TP2' | 'TP1_BE' | 'SL' | 'EXPIRED'; closedAtSec: number } | null;
}

export function loadPaperState(filePath: string = DEFAULT_PAPER_STATE_PATH): PaperTrackerState {
  if (!fs.existsSync(filePath)) return { openPaper: null, lastClosed: null };
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<PaperTrackerState>;
    return {
      openPaper: raw.openPaper ?? null,
      lastClosed: raw.lastClosed ?? null,
    };
  } catch {
    return { openPaper: null, lastClosed: null };
  }
}

export function savePaperState(state: PaperTrackerState, filePath: string = DEFAULT_PAPER_STATE_PATH): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8');
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function buildOutcomeRecord(
  trade: OpenPaperTrade,
  outcome: 'TP2' | 'TP1_BE' | 'SL' | 'EXPIRED',
  pnlUsd: number,
  closedAtSec: number,
): DecisionLogRecord {
  const rMultiple = trade.risk > 0 ? round3(pnlUsd / trade.risk) : 0;
  return {
    kind: 'OUTCOME',
    recordedAt: new Date(closedAtSec * 1000).toISOString(),
    timestamp: trade.timestamp,
    symbol: 'XAU/USD',
    action: trade.direction,
    grade: trade.grade,
    setupType: trade.setupType,
    h1Regime: trade.h1Regime,
    h1Exhausted: trade.h1Exhausted,
    m15Structure: trade.m15Structure,
    reasons: trade.reasons,
    entry: trade.entry,
    stopLoss: trade.stopLoss,
    tp1: trade.tp1,
    tp2: trade.tp2,
    risk: trade.risk,
    outcome,
    pnlUsd: round2(pnlUsd),
    rMultiple,
  };
}

/**
 * Pure deterministic step:
 * 1. Scores any open paper position against newly closed M5 candles (same-bar SL & TP = SL).
 * 2. If no paper position is open and `decision` is BUY/SELL (and cooldown allows), opens a new paper position.
 */
export function stepPaperTracker(
  prevState: PaperTrackerState,
  m5Candles: readonly OHLCVCandle[],
  decision: IntelligentDecision,
  costUsd: number = PAPER_EXEC_COST_USD,
): { state: PaperTrackerState; closedOutcome: DecisionLogRecord | null; openedNew: boolean } {
  let openPaper: OpenPaperTrade | null = prevState.openPaper ? { ...prevState.openPaper } : null;
  let lastClosed = prevState.lastClosed ? { ...prevState.lastClosed } : null;
  let closedOutcome: DecisionLogRecord | null = null;

  // 1. Track open paper position across closed M5 candles strictly after lastCheckedBarTime
  if (openPaper) {
    const newBars = m5Candles
      .filter((b) => b.isConfirmed !== false && b.time > openPaper!.lastCheckedBarTime)
      .sort((a, b) => a.time - b.time);

    for (const bar of newBars) {
      const barCloseSec = bar.time + 300;
      openPaper.lastCheckedBarTime = bar.time;
      const buy = openPaper.direction === 'BUY';
      const slPrice = openPaper.tp1Hit ? openPaper.entry : openPaper.stopLoss;
      const hitSl = buy ? bar.low <= slPrice : bar.high >= slPrice;
      const hitTp1 = buy ? bar.high >= openPaper.tp1 : bar.low <= openPaper.tp1;
      const hitTp2 = buy ? bar.high >= openPaper.tp2 : bar.low <= openPaper.tp2;

      if (!openPaper.tp1Hit) {
        if (hitSl) {
          closedOutcome = buildOutcomeRecord(openPaper, 'SL', -openPaper.risk - costUsd, barCloseSec);
          lastClosed = { direction: openPaper.direction, status: 'SL', closedAtSec: barCloseSec };
          openPaper = null;
          break;
        }
        if (hitTp2) {
          const pnl = (0.5 * INTELLIGENT_XAU.tp1R + 0.5 * INTELLIGENT_XAU.tp2R) * openPaper.risk - costUsd;
          closedOutcome = buildOutcomeRecord(openPaper, 'TP2', pnl, barCloseSec);
          lastClosed = { direction: openPaper.direction, status: 'TP2', closedAtSec: barCloseSec };
          openPaper = null;
          break;
        }
        if (hitTp1) {
          openPaper.tp1Hit = true;
        }
      } else {
        if (hitTp2) {
          const pnl = (0.5 * INTELLIGENT_XAU.tp1R + 0.5 * INTELLIGENT_XAU.tp2R) * openPaper.risk - costUsd;
          closedOutcome = buildOutcomeRecord(openPaper, 'TP2', pnl, barCloseSec);
          lastClosed = { direction: openPaper.direction, status: 'TP2', closedAtSec: barCloseSec };
          openPaper = null;
          break;
        }
        if (hitSl) {
          // Leg A banked at TP1 (1.2R), Leg B stopped at Break-Even (0R)
          const pnl = 0.5 * INTELLIGENT_XAU.tp1R * openPaper.risk - costUsd;
          closedOutcome = buildOutcomeRecord(openPaper, 'TP1_BE', pnl, barCloseSec);
          lastClosed = { direction: openPaper.direction, status: 'TP1_BE', closedAtSec: barCloseSec };
          openPaper = null;
          break;
        }
      }

      if (barCloseSec - openPaper.timestamp >= 24 * 3600) {
        const move = buy ? bar.close - openPaper.entry : openPaper.entry - bar.close;
        const pnl = (openPaper.tp1Hit ? 0.5 * INTELLIGENT_XAU.tp1R * openPaper.risk + 0.5 * move : move) - costUsd;
        closedOutcome = buildOutcomeRecord(openPaper, 'EXPIRED', pnl, barCloseSec);
        lastClosed = { direction: openPaper.direction, status: 'EXPIRED', closedAtSec: barCloseSec };
        openPaper = null;
        break;
      }
    }
  }

  // 2. Open new paper position if flat, signal is BUY/SELL, and 3-candle SL cooldown is not active
  let openedNew = false;
  if (
    !openPaper &&
    decision.action !== 'WAIT' &&
    decision.grade !== 'WAIT' &&
    decision.entry != null &&
    decision.stopLoss != null &&
    decision.tp1 != null &&
    decision.tp2 != null &&
    decision.risk != null
  ) {
    const cooldownActive = Boolean(
      lastClosed &&
        lastClosed.status === 'SL' &&
        lastClosed.direction === decision.action &&
        decision.timestamp - lastClosed.closedAtSec < INTELLIGENT_XAU.cooldownBars * 300,
    );

    if (!cooldownActive) {
      const latestBarTime = m5Candles.at(-1)?.time ?? decision.timestamp - 300;
      openPaper = {
        timestamp: decision.timestamp,
        openedAt: new Date(decision.timestamp * 1000).toISOString(),
        direction: decision.action,
        grade: decision.grade,
        setupType: decision.setupType,
        h1Regime: decision.h1.regime,
        h1Exhausted: decision.h1.exhausted,
        m15Structure: decision.m15?.structure ?? 'NEUTRAL',
        reasons: decision.reasons,
        entry: decision.entry,
        stopLoss: decision.stopLoss,
        tp1: decision.tp1,
        tp2: decision.tp2,
        risk: decision.risk,
        tp1Hit: false,
        lastCheckedBarTime: latestBarTime,
      };
      openedNew = true;
    }
  }

  return { state: { openPaper, lastClosed }, closedOutcome, openedNew };
}
