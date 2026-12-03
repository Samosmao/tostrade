import { computeConfluence } from '@/lib/indicators/confluence';
import { calculateXauusdLotSize } from '@/lib/risk/riskEngine';
import { TIMEFRAME_METADATA, type OHLCVCandle, type Timeframe } from '@/types/market';

export interface BacktestTradeRecord {
  side: 'BUY' | 'SELL';
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  stopLoss: number;
  takeProfit: number;
  lots: number;
  pnlUsd: number;
  exitReason: 'TP' | 'SL' | 'END_OF_DATA';
}

export interface BacktestSummary {
  symbol: 'XAUUSD';
  timeframe: Timeframe;
  initialBalance: number;
  finalBalance: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRate: number;
  profitFactor: number;
  maxDrawdownPct: number;
  equityCurve: Array<{ time: number; equity: number }>;
  trades: BacktestTradeRecord[];
}

export function runHistoricalBacktest(params: {
  candles: readonly OHLCVCandle[];
  timeframe: Timeframe;
  initialBalance?: number;
  riskPerTradePct?: number;
  contractSize?: number;
  minimumRules?: number;
  stopAtr?: number;
  targetR?: number;
}): BacktestSummary {
  const {
    candles,
    timeframe,
    initialBalance = 10000,
    riskPerTradePct = 1.0,
    contractSize = 100,
    minimumRules = 4,
    stopAtr = 1.5,
    targetR = 2.0,
  } = params;

  const bounded = candles.slice(-2500);
  const meta = TIMEFRAME_METADATA[timeframe];
  const nowSec = bounded.length ? bounded[bounded.length - 1]!.time + meta.seconds : Math.floor(Date.now() / 1000);
  const points = computeConfluence(bounded, meta.seconds, nowSec, {
    enabled: true,
    lines: false,
    diamonds: false,
    zones: false,
    momentum: true,
    bodyAtr: 0.4,
    sentimentThreshold: 60,
    minimumRules,
    stopAtr,
    targetR,
    sessionHourUtc: 8,
  });

  const candleByTime = new Map<number, OHLCVCandle>();
  for (const c of bounded) candleByTime.set(c.time, c);

  let balance = initialBalance;
  let peakEquity = initialBalance;
  let maxDrawdownPct = 0;
  const equityCurve: Array<{ time: number; equity: number }> = [];
  const trades: BacktestTradeRecord[] = [];

  let openTrade: {
    side: 'BUY' | 'SELL';
    entryTime: number;
    entryPrice: number;
    stopLoss: number;
    takeProfit: number;
    lots: number;
  } | null = null;

  for (const pt of points) {
    const bar = candleByTime.get(pt.time);
    if (!bar) continue;

    if (openTrade) {
      let exitPrice: number | null = null;
      let exitReason: 'TP' | 'SL' | null = null;

      if (openTrade.side === 'BUY') {
        if (bar.low <= openTrade.stopLoss) {
          exitPrice = openTrade.stopLoss;
          exitReason = 'SL';
        } else if (bar.high >= openTrade.takeProfit) {
          exitPrice = openTrade.takeProfit;
          exitReason = 'TP';
        }
      } else {
        if (bar.high >= openTrade.stopLoss) {
          exitPrice = openTrade.stopLoss;
          exitReason = 'SL';
        } else if (bar.low <= openTrade.takeProfit) {
          exitPrice = openTrade.takeProfit;
          exitReason = 'TP';
        }
      }

      if (exitPrice !== null && exitReason !== null) {
        const diff =
          openTrade.side === 'BUY'
            ? exitPrice - openTrade.entryPrice
            : openTrade.entryPrice - exitPrice;
        const pnlUsd = Number((diff * openTrade.lots * contractSize).toFixed(2));
        balance = Number((balance + pnlUsd).toFixed(2));
        peakEquity = Math.max(peakEquity, balance);
        const dd = peakEquity > 0 ? ((peakEquity - balance) / peakEquity) * 100 : 0;
        maxDrawdownPct = Math.max(maxDrawdownPct, Number(dd.toFixed(2)));

        trades.push({
          side: openTrade.side,
          entryTime: openTrade.entryTime,
          exitTime: bar.time,
          entryPrice: openTrade.entryPrice,
          exitPrice,
          stopLoss: openTrade.stopLoss,
          takeProfit: openTrade.takeProfit,
          lots: openTrade.lots,
          pnlUsd,
          exitReason,
        });
        equityCurve.push({ time: bar.time, equity: balance });
        openTrade = null;
      }
    }

    if (!openTrade && (pt.action === 'BUY' || pt.action === 'SELL') && pt.entry && pt.stop && pt.target2) {
      const sizing = calculateXauusdLotSize({
        equity: balance,
        riskPerTradePct,
        entryPrice: pt.entry,
        stopLoss: pt.stop,
        contractSize,
        volumeMin: 0.01,
        volumeMax: 50,
        volumeStep: 0.01,
      });

      if (sizing.lots >= 0.01) {
        openTrade = {
          side: pt.action,
          entryTime: bar.time,
          entryPrice: pt.entry,
          stopLoss: pt.stop,
          takeProfit: pt.target2,
          lots: sizing.lots,
        };
      }
    }
  }

  if (openTrade && bounded.length > 0) {
    const last = bounded[bounded.length - 1]!;
    const diff =
      openTrade.side === 'BUY'
        ? last.close - openTrade.entryPrice
        : openTrade.entryPrice - last.close;
    const pnlUsd = Number((diff * openTrade.lots * contractSize).toFixed(2));
    balance = Number((balance + pnlUsd).toFixed(2));
    trades.push({
      side: openTrade.side,
      entryTime: openTrade.entryTime,
      exitTime: last.time,
      entryPrice: openTrade.entryPrice,
      exitPrice: last.close,
      stopLoss: openTrade.stopLoss,
      takeProfit: openTrade.takeProfit,
      lots: openTrade.lots,
      pnlUsd,
      exitReason: 'END_OF_DATA',
    });
    equityCurve.push({ time: last.time, equity: balance });
  }

  const winningTrades = trades.filter((t) => t.pnlUsd > 0).length;
  const losingTrades = trades.filter((t) => t.pnlUsd <= 0).length;
  const grossProfit = trades.filter((t) => t.pnlUsd > 0).reduce((s, t) => s + t.pnlUsd, 0);
  const grossLoss = Math.abs(trades.filter((t) => t.pnlUsd < 0).reduce((s, t) => s + t.pnlUsd, 0));

  return {
    symbol: 'XAUUSD',
    timeframe,
    initialBalance,
    finalBalance: balance,
    totalTrades: trades.length,
    winningTrades,
    losingTrades,
    winRate: trades.length ? Number(((winningTrades / trades.length) * 100).toFixed(2)) : 0,
    profitFactor: grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : grossProfit > 0 ? 99 : 0,
    maxDrawdownPct,
    equityCurve,
    trades,
  };
}
