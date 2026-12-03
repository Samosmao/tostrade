import { z } from 'zod';

export const RiskProfileInputSchema = z.object({
  riskPerTradePct: z.number().positive().max(5),
  maxDailyLossPct: z.number().positive().max(25),
  maxDrawdownPct: z.number().positive().max(50),
  maxOpenPositions: z.number().int().min(1).max(20),
  maxSpreadPoints: z.number().nonnegative().max(500),
  maxSlippagePoints: z.number().nonnegative().max(200),
  minRiskReward: z.number().min(0.5).max(10),
  killSwitchActive: z.boolean(),
});

export type RiskProfileInput = z.infer<typeof RiskProfileInputSchema>;

export interface AccountRiskSnapshot {
  accountMode: 'DEMO' | 'LIVE';
  liveExecutionEnabled: boolean;
  balance: number;
  equity: number;
  peakEquity: number;
  dailyPnlUsd: number;
  freeMargin: number;
  leverage: number;
  contractSize: number;
  volumeMin: number;
  volumeMax: number;
  volumeStep: number;
}

export interface OrderRiskEvaluationInput {
  symbol: string;
  side: 'BUY' | 'SELL';
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  spreadPoints: number;
  expectedSlippagePoints?: number;
  openPositionsCount: number;
  botStatus?: 'STOPPED' | 'RUNNING' | 'PAUSED' | 'KILLED';
  account: AccountRiskSnapshot;
  riskProfile: RiskProfileInput;
}

export interface OrderRiskEvaluationResult {
  approved: boolean;
  normalizedSymbol: 'XAUUSD' | null;
  lots: number;
  riskAmountUsd: number;
  estimatedMarginUsd: number;
  riskReward: number;
  rejectionReasons: string[];
}

export function normalizeXauusdSymbol(symbol: string): 'XAUUSD' | null {
  const cleaned = symbol.trim().toUpperCase();
  if (cleaned === 'XAUUSD' || cleaned === 'XAU/USD') {
    return 'XAUUSD';
  }
  return null;
}

export function calculateXauusdLotSize(params: {
  equity: number;
  riskPerTradePct: number;
  entryPrice: number;
  stopLoss: number;
  contractSize: number;
  volumeMin: number;
  volumeMax: number;
  volumeStep: number;
}): { lots: number; rawLots: number; riskAmountUsd: number } {
  const {
    equity,
    riskPerTradePct,
    entryPrice,
    stopLoss,
    contractSize,
    volumeMin,
    volumeMax,
    volumeStep,
  } = params;

  if (
    equity <= 0 ||
    riskPerTradePct <= 0 ||
    contractSize <= 0 ||
    volumeStep <= 0 ||
    !Number.isFinite(entryPrice) ||
    !Number.isFinite(stopLoss)
  ) {
    return { lots: 0, rawLots: 0, riskAmountUsd: 0 };
  }

  const stopDistance = Math.abs(entryPrice - stopLoss);
  if (stopDistance <= 0) {
    return { lots: 0, rawLots: 0, riskAmountUsd: 0 };
  }

  const riskAmountUsd = Number(((equity * riskPerTradePct) / 100).toFixed(2));
  const rawLots = riskAmountUsd / (stopDistance * contractSize);

  if (!Number.isFinite(rawLots) || rawLots < volumeMin) {
    return { lots: 0, rawLots, riskAmountUsd };
  }

  const stepped = Math.floor(rawLots / volumeStep + 1e-9) * volumeStep;
  const precision = Math.max(0, (volumeStep.toString().split('.')[1] ?? '').length);
  const clamped = Math.min(volumeMax, Math.max(volumeMin, Number(stepped.toFixed(precision))));

  return { lots: clamped, rawLots, riskAmountUsd };
}

export function evaluateOrderRisk(input: OrderRiskEvaluationInput): OrderRiskEvaluationResult {
  const reasons: string[] = [];
  const normalizedSymbol = normalizeXauusdSymbol(input.symbol);

  if (!normalizedSymbol) {
    reasons.push(`Symbol "${input.symbol}" is rejected: only XAUUSD is permitted.`);
  }

  if (input.account.accountMode !== 'DEMO' || input.account.liveExecutionEnabled) {
    reasons.push('Real-money / LIVE trading is strictly prohibited. Only MT5 DEMO accounts are allowed.');
  }

  if (input.riskProfile.killSwitchActive) {
    reasons.push('Emergency kill switch is active.');
  }

  if (input.botStatus === 'KILLED') {
    reasons.push('Trading bot is in KILLED state.');
  }

  if (input.openPositionsCount >= input.riskProfile.maxOpenPositions) {
    reasons.push(
      `Maximum open positions limit reached (${input.openPositionsCount}/${input.riskProfile.maxOpenPositions}).`
    );
  }

  if (input.spreadPoints > input.riskProfile.maxSpreadPoints) {
    reasons.push(
      `Spread ${input.spreadPoints} pts exceeds limit of ${input.riskProfile.maxSpreadPoints} pts.`
    );
  }

  const slippage = input.expectedSlippagePoints ?? 0;
  if (slippage > input.riskProfile.maxSlippagePoints) {
    reasons.push(
      `Expected slippage ${slippage} pts exceeds limit of ${input.riskProfile.maxSlippagePoints} pts.`
    );
  }

  if (input.account.balance > 0 && input.account.dailyPnlUsd < 0) {
    const dailyLossPct = (Math.abs(input.account.dailyPnlUsd) / input.account.balance) * 100;
    if (dailyLossPct >= input.riskProfile.maxDailyLossPct) {
      reasons.push(
        `Daily loss limit breached (${dailyLossPct.toFixed(2)}% >= ${input.riskProfile.maxDailyLossPct}%).`
      );
    }
  }

  if (input.account.peakEquity > 0) {
    const drawdownPct =
      ((input.account.peakEquity - input.account.equity) / input.account.peakEquity) * 100;
    if (drawdownPct >= input.riskProfile.maxDrawdownPct) {
      reasons.push(
        `Maximum drawdown limit breached (${drawdownPct.toFixed(2)}% >= ${input.riskProfile.maxDrawdownPct}%).`
      );
    }
  }

  const { side, entryPrice, stopLoss, takeProfit } = input;
  if (
    !Number.isFinite(entryPrice) ||
    !Number.isFinite(stopLoss) ||
    !Number.isFinite(takeProfit) ||
    entryPrice <= 0 ||
    stopLoss <= 0 ||
    takeProfit <= 0
  ) {
    reasons.push('Invalid or incomplete order price levels.');
  } else if (side === 'BUY' && !(stopLoss < entryPrice && entryPrice < takeProfit)) {
    reasons.push('Invalid BUY geometry: requires stopLoss < entryPrice < takeProfit.');
  } else if (side === 'SELL' && !(takeProfit < entryPrice && entryPrice < stopLoss)) {
    reasons.push('Invalid SELL geometry: requires takeProfit < entryPrice < stopLoss.');
  }

  const riskDist = Math.abs(entryPrice - stopLoss);
  const rewardDist = Math.abs(takeProfit - entryPrice);
  const riskReward = riskDist > 0 ? Number((rewardDist / riskDist).toFixed(2)) : 0;

  if (riskReward < input.riskProfile.minRiskReward) {
    reasons.push(
      `Risk-to-reward ${riskReward.toFixed(2)} is below minimum ${input.riskProfile.minRiskReward.toFixed(2)}.`
    );
  }

  const sizing = calculateXauusdLotSize({
    equity: input.account.equity,
    riskPerTradePct: input.riskProfile.riskPerTradePct,
    entryPrice,
    stopLoss,
    contractSize: input.account.contractSize,
    volumeMin: input.account.volumeMin,
    volumeMax: input.account.volumeMax,
    volumeStep: input.account.volumeStep,
  });

  if (sizing.lots <= 0) {
    reasons.push(
      `Calculated lot size (${sizing.rawLots.toFixed(4)}) is below broker minimum (${input.account.volumeMin}).`
    );
  }

  const leverage = Math.max(1, input.account.leverage);
  const estimatedMarginUsd = Number(
    ((sizing.lots * input.account.contractSize * entryPrice) / leverage).toFixed(2)
  );

  if (sizing.lots > 0 && estimatedMarginUsd > input.account.freeMargin) {
    reasons.push(
      `Insufficient free margin: required $${estimatedMarginUsd.toFixed(2)} > available $${input.account.freeMargin.toFixed(2)}.`
    );
  }

  return {
    approved: reasons.length === 0,
    normalizedSymbol,
    lots: reasons.length === 0 ? sizing.lots : 0,
    riskAmountUsd: sizing.riskAmountUsd,
    estimatedMarginUsd,
    riskReward,
    rejectionReasons: reasons,
  };
}
