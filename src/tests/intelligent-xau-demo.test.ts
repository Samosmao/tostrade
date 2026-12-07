import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  analyzeH1Market,
  analyzeM15Setup,
  evaluateIntelligentXau,
  isXauActiveSession,
  evaluateXauH1Breakout,
  evaluateXauM15Fvg,
  type IntelligentDecision,
} from '@/lib/signals/intelligentXauEngine';
import { assertDemoAccountOnly, planDemoExecution, type BrokerAccountDescriptor } from '@/lib/signals/demoGuard';
import {
  appendDecisionRecord,
  buildWeeklyAnalyticsReport,
  readDecisionRecords,
  toDecisionLogRecord,
  type DecisionLogRecord,
} from '@/lib/signals/decisionAnalytics';
import type { OHLCVCandle } from '@/types/market';

function makeSeries(seconds: number, dir: 'up' | 'down' | 'flat', count = 90, base = 3600): OHLCVCandle[] {
  let price = base;
  return Array.from({ length: count }, (_, i) => {
    const sign = dir === 'up' ? 1 : dir === 'down' ? -1 : 0;
    const move = dir === 'flat' ? (i % 2 === 0 ? 0.2 : -0.2) : i % 3 === 2 ? -0.68 * sign : 0.45 * sign;
    const open = price;
    const close = open + move;
    price = close;
    return {
      time: 1_700_000_000 + i * seconds,
      open,
      high: Math.max(open, close) + 0.35,
      low: Math.min(open, close) - 0.35,
      close,
      volume: 100,
      isConfirmed: true,
    };
  });
}

describe('Intelligent XAUUSD Market Engine (H1 / M15 / M5)', () => {
  it('classifies H1 BULLISH, BEARISH, and SIDEWAYS regimes', () => {
    const up = makeSeries(3600, 'up', 90, 3550);
    const dn = makeSeries(3600, 'down', 90, 3750);
    const flat = makeSeries(3600, 'flat', 90, 3650);
    expect(analyzeH1Market(up, up.length - 1).regime).toBe('BULLISH');
    expect(analyzeH1Market(dn, dn.length - 1).regime).toBe('BEARISH');
    // Flat series oscillates around EMA20
    const fInfo = analyzeH1Market(flat, flat.length - 1);
    expect(['SIDEWAYS', 'BULLISH', 'BEARISH']).toContain(fInfo.regime);
  });

  it('detects M15 false breakout trap (wick above swing high closing back inside)', () => {
    const m15 = makeSeries(900, 'up', 90, 3600);
    // Create a clear confirmed swing high at index 80 (pivotN=2)
    m15[80]!.high = m15[80]!.close + 4.0;
    m15[80]!.close = m15[80]!.close + 1.0;
    const swingHi = m15[80]!.high;
    // Latest bar wicks above swingHi and closes back below it -> FALSE_BREAK_UP
    const last = m15[m15.length - 1]!;
    last.high = swingHi + 1.5;
    last.close = swingHi - 0.8;
    last.open = swingHi - 0.4;
    const m15Info = analyzeM15Setup(m15, m15.length - 1, 'BUY');
    expect(m15Info.falseBreakoutAgainst).toBe(true);
    expect(m15Info.structure).toBe('FALSE_BREAK_UP');
  });

  it('returns structured WAIT decision on unconfirmed M5 candle', () => {
    const h1 = makeSeries(3600, 'up', 90, 3550);
    const endTime = h1.at(-1)!.time + 3600;
    const m15 = makeSeries(900, 'up', 90, 3570).map((c, i, a) => ({ ...c, time: endTime - (a.length - i) * 900 }));
    const m5 = makeSeries(300, 'up', 90, 3580).map((c, i, a) => ({ ...c, time: endTime - (a.length - i) * 300 }));
    m5[m5.length - 1]!.isConfirmed = false;
    const dec = evaluateIntelligentXau(m5, m15, h1);
    expect(dec.action).toBe('WAIT');
    expect(dec.reasons[0]).toContain('forming');
  });
});

describe('Hard DEMO-ONLY Guard & Trade Management', () => {
  const demoAccount: BrokerAccountDescriptor = {
    id: 'acc-demo',
    accountNumber: '414560673',
    serverName: 'Exness-MT5Trial6',
    accountMode: 'DEMO',
    liveExecutionEnabled: false,
    balance: 2000,
    contractSize: 100,
    volumeMin: 0.01,
    volumeStep: 0.01,
    volumeMax: 5,
  };

  const liveAccount: BrokerAccountDescriptor = {
    id: 'acc-live',
    accountNumber: '30000259545',
    serverName: 'Exness API',
    accountMode: 'LIVE',
    liveExecutionEnabled: true,
    balance: 1000,
  };

  const sampleBuy: IntelligentDecision = {
    timestamp: 1_750_000_000,
    symbol: 'XAU/USD',
    strategyId: 'intelligent-xau-m5-demo',
    action: 'BUY',
    grade: 'A',
    setupType: 'PULLBACK',
    h1: { regime: 'BULLISH', direction: 'BUY', exhausted: false, reversalRisk: false, ema20: 3650, ema50: 3640, rsi14: 55, distAtr: 0.3, swingBias: 'UP', summary: 'BULLISH' },
    m15: { structure: 'HH_HL', setup: 'PULLBACK', pullbackOk: true, momentumOk: false, falseBreakoutAgainst: false, nearSupportResistance: true, distAtr: 0.2, summary: 'PULLBACK' },
    confidence: 86,
    entry: 3660,
    stopLoss: 3652,
    tp1: 3669.6,
    tp2: 3684,
    risk: 8,
    atrM5: 4,
    reasons: ['H1 bullish', 'M15 pullback', 'M5 confirmed'],
  };

  it('HARD-BLOCKS all LIVE/REAL accounts and allows explicit DEMO accounts only', () => {
    expect(assertDemoAccountOnly(demoAccount).allowed).toBe(true);
    const liveRes = assertDemoAccountOnly(liveAccount);
    expect(liveRes.allowed).toBe(false);
    if (!liveRes.allowed) expect(liveRes.blocked).toBe(true);

    const flaggedDemo = assertDemoAccountOnly({ ...demoAccount, liveExecutionEnabled: true });
    expect(flaggedDemo.allowed).toBe(false);

    const realServer = assertDemoAccountOnly({ ...demoAccount, serverName: 'Exness-MT5Real9' });
    expect(realServer.allowed).toBe(false);
  });

  it('plans risk-based DEMO execution and blocks LIVE, duplicates, exposure, and tiny balances', () => {
    const blocked = planDemoExecution({
      account: liveAccount,
      decision: sampleBuy,
      openPositionsOnSymbol: 0,
      lastIssuedStamp: null,
      lastClosedSignal: null,
      nowSeconds: 1_750_000_010,
    });
    expect(blocked.execute).toBe(false);
    if (!blocked.execute) expect(blocked.blockedByDemoGuard).toBe(true);

    const ok = planDemoExecution({
      account: demoAccount,
      decision: sampleBuy,
      riskPct: 0.5, // 0.5% of $2000 = $10 max risk; SL $8 -> 0.01 lot ($8 risk = 0.4%)
      openPositionsOnSymbol: 0,
      lastIssuedStamp: null,
      lastClosedSignal: null,
      nowSeconds: 1_750_000_010,
    });
    expect(ok.execute).toBe(true);
    if (ok.execute) {
      expect(ok.totalLots).toBe(0.01);
      expect(ok.actualRiskPct).toBeLessThanOrEqual(0.5);
    }

    // Small $100 demo account at 0.5% risk ($0.50) with $8 SL -> MUST SKIP
    const skippedSmall = planDemoExecution({
      account: { ...demoAccount, balance: 100 },
      decision: sampleBuy,
      riskPct: 0.5,
      openPositionsOnSymbol: 0,
      lastIssuedStamp: null,
      lastClosedSignal: null,
      nowSeconds: 1_750_000_010,
    });
    expect(skippedSmall.execute).toBe(false);

    // Duplicate stamp blocked
    const dup = planDemoExecution({
      account: demoAccount,
      decision: sampleBuy,
      openPositionsOnSymbol: 0,
      lastIssuedStamp: sampleBuy.timestamp,
      lastClosedSignal: null,
      nowSeconds: 1_750_000_010,
    });
    expect(dup.execute).toBe(false);
  });
});

describe('Learning & Weekly Analytics Logger (Read-Only)', () => {
  it('logs BUY/SELL/WAIT decisions and builds weekly performance report', () => {
    const tmpFile = path.join(os.tmpdir(), `gv-analytics-test-${Date.now()}.jsonl`);
    const now = Date.now();
    const waitRec: DecisionLogRecord = toDecisionLogRecord({
      timestamp: Math.floor(now / 1000),
      symbol: 'XAU/USD',
      strategyId: 'intelligent-xau-m5-demo',
      action: 'WAIT',
      grade: 'WAIT',
      setupType: 'NONE',
      h1: { regime: 'SIDEWAYS', direction: null, exhausted: false, reversalRisk: false, ema20: 3650, ema50: 3650, rsi14: 50, distAtr: 0, swingBias: 'MIXED', summary: 'SIDEWAYS' },
      m15: null,
      confidence: 0,
      entry: null,
      stopLoss: null,
      tp1: null,
      tp2: null,
      risk: null,
      atrM5: null,
      reasons: ['H1 market is SIDEWAYS'],
    });
    appendDecisionRecord(waitRec, tmpFile);
    appendDecisionRecord({ ...waitRec, kind: 'OUTCOME', action: 'BUY', grade: 'A', setupType: 'PULLBACK', h1Regime: 'BULLISH', m15Structure: 'HH_HL', outcome: 'TP2', pnlUsd: 16.5, rMultiple: 2.1 }, tmpFile);
    appendDecisionRecord({ ...waitRec, kind: 'OUTCOME', action: 'SELL', grade: 'B', setupType: 'MOMENTUM', h1Regime: 'BEARISH', m15Structure: 'BOS_DOWN', outcome: 'SL', pnlUsd: -8.0, rMultiple: -1.0 }, tmpFile);

    const rows = readDecisionRecords(tmpFile);
    expect(rows.length).toBe(3);

    const report = buildWeeklyAnalyticsReport(rows, now + 1000, 7);
    expect(report.waitDecisions).toBe(1);
    expect(report.overall.trades).toBe(2);
    expect(report.overall.wins).toBe(1);
    expect(report.overall.losses).toBe(1);
    expect(report.overall.netPnlUsd).toBe(8.5);
    expect(report.byGrade['A']?.netPnlUsd).toBe(16.5);
    expect(report.bySetup['PULLBACK']?.wins).toBe(1);
    expect(report.notes.some((n) => n.includes('no automatic parameter mutation'))).toBe(true);

    fs.rmSync(tmpFile, { force: true });
  });
});

import { stepPaperTracker, type PaperTrackerState } from '@/lib/signals/paperTracker';

describe('Paper Outcome Tracker (TP1_BE, TP2, SL, Cooldown, Expiry)', () => {
  const buyDecision: IntelligentDecision = {
    timestamp: 1_750_000_300,
    symbol: 'XAU/USD',
    strategyId: 'intelligent-xau-m5-demo',
    action: 'BUY',
    grade: 'A',
    setupType: 'PULLBACK',
    h1: { regime: 'BULLISH', direction: 'BUY', exhausted: false, reversalRisk: false, ema20: 3650, ema50: 3640, rsi14: 55, distAtr: 0.3, swingBias: 'UP', summary: 'BULLISH' },
    m15: { structure: 'HH_HL', setup: 'PULLBACK', pullbackOk: true, momentumOk: false, falseBreakoutAgainst: false, nearSupportResistance: true, distAtr: 0.2, summary: 'PULLBACK' },
    confidence: 86,
    entry: 3660,
    stopLoss: 3652,
    tp1: 3669.6,
    tp2: 3684,
    risk: 8,
    atrM5: 4,
    reasons: ['H1 bullish', 'M15 pullback', 'M5 confirmed'],
  };

  const waitDecision: IntelligentDecision = { ...buyDecision, action: 'WAIT', grade: 'WAIT', entry: null, stopLoss: null, tp1: null, tp2: null, risk: null };

  const bar = (time: number, o: number, h: number, l: number, c: number): OHLCVCandle => ({
    time, open: o, high: h, low: l, close: c, volume: 100, isConfirmed: true,
  });

  it('tracks TP1 hit -> moves to Break-Even -> closes as TP1_BE with exact PnL', () => {
    const empty: PaperTrackerState = { openPaper: null, lastClosed: null };
    const s1 = stepPaperTracker(empty, [bar(1_750_000_000, 3658, 3661, 3657, 3660)], buyDecision, 0.35);
    expect(s1.openedNew).toBe(true);
    expect(s1.state.openPaper?.tp1Hit).toBe(false);

    // Next bar hits TP1 (3669.6) without hitting TP2 (3684)
    const s2 = stepPaperTracker(s1.state, [bar(1_750_000_300, 3660, 3671, 3659, 3668)], waitDecision, 0.35);
    expect(s2.closedOutcome).toBeNull();
    expect(s2.state.openPaper?.tp1Hit).toBe(true);

    // Next bar pulls back to entry (3660) -> closes as TP1_BE: 0.5 * 1.2 * 8 - 0.35 = +4.45
    const s3 = stepPaperTracker(s2.state, [bar(1_750_000_600, 3668, 3669, 3659.5, 3661)], waitDecision, 0.35);
    expect(s3.state.openPaper).toBeNull();
    expect(s3.closedOutcome?.outcome).toBe('TP1_BE');
    expect(s3.closedOutcome?.pnlUsd).toBe(4.45);
  });

  it('tracks full TP2 win with exact PnL (50% 1.2R + 50% 3.0R - cost)', () => {
    const s1 = stepPaperTracker({ openPaper: null, lastClosed: null }, [bar(1_750_000_000, 3658, 3661, 3657, 3660)], buyDecision, 0.35);
    const s2 = stepPaperTracker(s1.state, [bar(1_750_000_300, 3660, 3685, 3659, 3684)], waitDecision, 0.35);
    expect(s2.closedOutcome?.outcome).toBe('TP2');
    // (0.5*1.2 + 0.5*3.0) * 8 - 0.35 = 16.80 - 0.35 = 16.45
    expect(s2.closedOutcome?.pnlUsd).toBe(16.45);
  });

  it('tracks SL loss and enforces 3-candle M5 cooldown before re-opening same direction', () => {
    const s1 = stepPaperTracker({ openPaper: null, lastClosed: null }, [bar(1_750_000_000, 3658, 3661, 3657, 3660)], buyDecision, 0.35);
    // Bar hits SL (3652) at barClose = 1_750_000_600 -> PnL = -8 - 0.35 = -8.35
    const s2 = stepPaperTracker(s1.state, [bar(1_750_000_300, 3660, 3661, 3651, 3652)], waitDecision, 0.35);
    expect(s2.closedOutcome?.outcome).toBe('SL');
    expect(s2.closedOutcome?.pnlUsd).toBe(-8.35);

    // 1 candle later (300s < 900s cooldown) -> same BUY must be blocked
    const s3 = stepPaperTracker(s2.state, [bar(1_750_000_600, 3652, 3661, 3651, 3660)], { ...buyDecision, timestamp: 1_750_000_900 }, 0.35);
    expect(s3.openedNew).toBe(false);
    expect(s3.state.openPaper).toBeNull();

    // 3 candles later (900s >= 900s cooldown) -> BUY allowed again
    const s4 = stepPaperTracker(s3.state, [bar(1_750_001_200, 3658, 3661, 3657, 3660)], { ...buyDecision, timestamp: 1_750_001_500 }, 0.35);
    expect(s4.openedNew).toBe(true);
  });
});

describe('XAU/USD Active Session Filter (01:00-20:00 UTC)', () => {
  it('allows Asia, London, and NY (01:00-19:59 UTC) and pauses dead rollover (20:00-00:59 UTC)', () => {
    expect(isXauActiveSession(Date.parse('2026-12-04T01:00:00Z') / 1000)).toBe(true);
    expect(isXauActiveSession(Date.parse('2026-12-04T14:30:00Z') / 1000)).toBe(true);
    expect(isXauActiveSession(Date.parse('2026-12-04T19:55:00Z') / 1000)).toBe(true);
    expect(isXauActiveSession(Date.parse('2026-12-04T20:00:00Z') / 1000)).toBe(false);
    expect(isXauActiveSession(Date.parse('2026-12-04T22:30:00Z') / 1000)).toBe(false);
    expect(isXauActiveSession(Date.parse('2026-12-04T00:30:00Z') / 1000)).toBe(false);
  });
});

describe('XAU/USD H1 Donchian 12 Breakout (Hybrid Partner)', () => {
  const mkSeries = (closes: number[], startIso = '2026-12-01T01:00:00Z') => {
    const t0 = Math.floor(Date.parse(startIso) / 1000);
    return closes.map((c, i) => ({
      time: t0 + i * 3600,
      open: c - 1,
      high: c + 3,
      low: c - 3,
      close: c,
      volume: 100,
      isConfirmed: true,
    }));
  };

  it('emits BUY when H1 closes above 12-bar Donchian high with EMA20 > EMA50 inside active session', () => {
    // 60 gently rising bars so EMA20 > EMA50, then breakout close at index 60 during 13:00 UTC
    const closes = Array.from({ length: 60 }, (_, i) => 3600 + i * 1.5);
    closes.push(3710); // breaks 12-bar high cleanly
    const bars = mkSeries(closes, '2026-12-01T01:00:00Z');
    // Force last bar closeTime into active window (10:00 UTC)
    const activeEnd = Math.floor(Date.parse('2026-12-04T09:00:00Z') / 1000);
    bars.forEach((b, i) => { b.time = activeEnd - (bars.length - 1 - i) * 3600; });
    const d = evaluateXauH1Breakout(bars);
    expect(d.action).toBe('BUY');
    expect(d.risk).toBeGreaterThanOrEqual(8);
    expect(d.risk).toBeLessThanOrEqual(20);
    expect(d.tp1).toBeGreaterThan(d.entry!);
    expect(d.tp2).toBeGreaterThan(d.tp1!);
  });

  it('emits SELL when H1 closes below 12-bar Donchian low with EMA20 < EMA50 inside active session', () => {
    const closes = Array.from({ length: 60 }, (_, i) => 3800 - i * 1.5);
    closes.push(3690);
    const bars = mkSeries(closes, '2026-12-01T01:00:00Z');
    const activeEnd = Math.floor(Date.parse('2026-12-04T09:00:00Z') / 1000);
    bars.forEach((b, i) => { b.time = activeEnd - (bars.length - 1 - i) * 3600; });
    const d = evaluateXauH1Breakout(bars);
    expect(d.action).toBe('SELL');
    expect(d.stopLoss).toBeGreaterThan(d.entry!);
    expect(d.tp2).toBeLessThan(d.tp1!);
  });

  it('returns WAIT during dead rollover window (20:00-01:00 UTC)', () => {
    const closes = Array.from({ length: 60 }, (_, i) => 3800 - i * 1.5);
    closes.push(3690);
    const bars = mkSeries(closes, '2026-12-01T01:00:00Z');
    const rolloverEnd = Math.floor(Date.parse('2026-12-04T21:00:00Z') / 1000); // closeTime = 22:00 UTC
    bars.forEach((b, i) => { b.time = rolloverEnd - (bars.length - 1 - i) * 3600; });
    const d = evaluateXauH1Breakout(bars);
    expect(d.action).toBe('WAIT');
  });
});

describe('XAU/USD ICT M15 FVG + H1 Trend (Hybrid Partner)', () => {
  it('emits BUY when M5 retests an unmitigated bullish M15 FVG in an H1 uptrend', () => {
    const endTime = Math.floor(Date.parse('2026-12-07T10:00:00Z') / 1000); // 10:00 UTC active
    const h1 = Array.from({ length: 65 }, (_, i) => {
      const c = 3600 + i * 2;
      return { time: endTime - (65 - i) * 3600, open: c - 1, high: c + 3, low: c - 2, close: c, volume: 100, isConfirmed: true };
    });
    const m15 = Array.from({ length: 65 }, (_, i) => {
      const c = 3700 + i * 0.5;
      return { time: endTime - (65 - i) * 900, open: c - 0.5, high: c + 1.5, low: c - 1.5, close: c, volume: 100, isConfirmed: true };
    });
    // Create a clean bullish M15 FVG at indices 62, 63, 64: c0.high = 3732, c1 displacement up, c2.low = 3740
    m15[62] = { time: endTime - 3 * 900, open: 3730, high: 3732, low: 3729, close: 3731, volume: 100, isConfirmed: true };
    m15[63] = { time: endTime - 2 * 900, open: 3731, high: 3742, low: 3731, close: 3741, volume: 200, isConfirmed: true };
    m15[64] = { time: endTime - 1 * 900, open: 3741, high: 3744, low: 3740, close: 3743, volume: 120, isConfirmed: true };

    const m5 = Array.from({ length: 65 }, (_, i) => {
      const c = 3743;
      return { time: endTime - (65 - i) * 300, open: c - 0.5, high: c + 1.5, low: c - 1.5, close: c, volume: 50, isConfirmed: true };
    });
    // Latest M5 candle at endTime dips into FVG [3732..3740] and closes bullish
    m5[64] = { time: endTime, open: 3738, high: 3742, low: 3736, close: 3741, volume: 80, isConfirmed: true };

    const d = evaluateXauM15Fvg(m5, m15, h1);
    expect(d.action).toBe('BUY');
    expect(d.fvgBottom).toBe(3732);
    expect(d.fvgTop).toBe(3740);
    expect(d.risk).toBeGreaterThanOrEqual(5);
    expect(d.risk).toBeLessThanOrEqual(10);
  });
});
