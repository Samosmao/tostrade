import { PriceLevelsValidation, SignalDirection } from '@/types/signal';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function isPositiveFinite(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0;
}

/**
 * Validates proposed Entry, Stop Loss, TP1, TP2, TP3 levels against strict
 * directional geometry, finite precision, ATR bounds, and Risk/Reward requirements.
 */
export function validateSignalPriceGeometry(params: {
  direction: SignalDirection;
  entry: number | null;
  stopLoss: number | null;
  tp1: number | null;
  tp2: number | null;
  tp3: number | null;
  atr: number | null;
  minRiskReward?: number;
}): PriceLevelsValidation {
  const { direction, entry, stopLoss, tp1, tp2, tp3, atr, minRiskReward = 1.0 } = params;
  const errors: string[] = [];

  if (direction === 'NO_TRADE') {
    return {
      isValid: true,
      errors: [],
      riskDollars: 0,
      rrTp1: 0,
      rrTp2: 0,
      rrTp3: 0,
    };
  }

  if (
    !isPositiveFinite(entry) ||
    !isPositiveFinite(stopLoss) ||
    !isPositiveFinite(tp1) ||
    !isPositiveFinite(tp2) ||
    !isPositiveFinite(tp3)
  ) {
    errors.push('All Entry, Stop Loss, and Take Profit levels must be positive finite numbers.');
    return {
      isValid: false,
      errors,
      riskDollars: 0,
      rrTp1: 0,
      rrTp2: 0,
      rrTp3: 0,
    };
  }

  const riskDollars = round2(Math.abs(entry - stopLoss));
  if (riskDollars < 0.5) {
    errors.push(`Stop Loss distance ($${riskDollars}) is too tight (< $0.50 on XAU/USD).`);
  }

  if (atr && isPositiveFinite(atr)) {
    if (riskDollars > atr * 12) {
      errors.push(
        `Stop Loss distance ($${riskDollars}) exceeds 12x ATR ($${round2(atr * 12)}), violating ATR consistency.`
      );
    }
  }

  if (direction === 'BUY') {
    if (stopLoss >= entry) {
      errors.push(`BUY signal requires Stop Loss (${stopLoss}) below Entry (${entry}).`);
    }
    if (tp1 <= entry) {
      errors.push(`BUY signal requires TP1 (${tp1}) above Entry (${entry}).`);
    }
    if (tp2 <= tp1) {
      errors.push(`BUY signal requires TP2 (${tp2}) above TP1 (${tp1}).`);
    }
    if (tp3 <= tp2) {
      errors.push(`BUY signal requires TP3 (${tp3}) above TP2 (${tp2}).`);
    }
  } else if (direction === 'SELL') {
    if (stopLoss <= entry) {
      errors.push(`SELL signal requires Stop Loss (${stopLoss}) above Entry (${entry}).`);
    }
    if (tp1 >= entry) {
      errors.push(`SELL signal requires TP1 (${tp1}) below Entry (${entry}).`);
    }
    if (tp2 >= tp1) {
      errors.push(`SELL signal requires TP2 (${tp2}) below TP1 (${tp1}).`);
    }
    if (tp3 >= tp2) {
      errors.push(`SELL signal requires TP3 (${tp3}) below TP2 (${tp2}).`);
    }
  }

  const reward1 = Math.abs(tp1 - entry);
  const reward2 = Math.abs(tp2 - entry);
  const reward3 = Math.abs(tp3 - entry);

  const rrTp1 = riskDollars > 0 ? round2(reward1 / riskDollars) : 0;
  const rrTp2 = riskDollars > 0 ? round2(reward2 / riskDollars) : 0;
  const rrTp3 = riskDollars > 0 ? round2(reward3 / riskDollars) : 0;

  if (rrTp2 < minRiskReward) {
    errors.push(
      `Primary target R:R (${rrTp2}) is below minimum threshold (${minRiskReward}).`
    );
  }

  return {
    isValid: errors.length === 0,
    errors,
    riskDollars,
    rrTp1,
    rrTp2,
    rrTp3,
  };
}
