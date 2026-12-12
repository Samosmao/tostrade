'use client';
import { NumericInput } from '@/components/ui/NumericInput';

import React, { useState } from 'react';
import { Play, TrendingUp } from 'lucide-react';
import { useAppStore } from '@/lib/store/useAppStore';

interface BacktestTrade {
  side: 'BUY' | 'SELL';
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  lots: number;
  pnlUsd: number;
  exitReason: string;
}

interface BacktestSummary {
  timeframe: string;
  initialBalance: number;
  finalBalance: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRate: number;
  profitFactor: number;
  maxDrawdownPct: number;
  trades: BacktestTrade[];
}

export function BacktestView() {
  const activeTimeframe = useAppStore((s) => s.activeTimeframe);
  const [timeframe, setTimeframe] = useState<'M1' | 'M5' | 'M15' | 'H1' | 'H4'>(
    (['M1', 'M5', 'M15', 'H1', 'H4'].includes(activeTimeframe) ? activeTimeframe : 'M15') as
      | 'M1'
      | 'M5'
      | 'M15'
      | 'H1'
      | 'H4'
  );
  const [riskPct, setRiskPct] = useState(1.0);
  const [summary, setSummary] = useState<BacktestSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function runTest() {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/backtest/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeframe, riskPerTradePct: riskPct, limit: 250 }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Backtest failed.');
      setSummary(data.summary);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Backtest failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-4 p-4 text-slate-100">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900 p-4">
        <div className="flex items-center gap-2.5">
          <TrendingUp className="h-5 w-5 text-amber-400" />
          <div>
            <h1 className="text-base font-semibold text-white">XAUUSD Historical Backtester & Replay</h1>
            <p className="text-xs text-slate-400">Deterministic candle-by-candle simulation with MT5 lot sizing</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Backtest timeframe"
            value={timeframe}
            onChange={(e) => setTimeframe(e.target.value as 'M1' | 'M5' | 'M15' | 'H1' | 'H4')}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
          >
            {['M1', 'M5', 'M15', 'H1', 'H4'].map((tf) => (
              <option key={tf} value={tf}>{tf}</option>
            ))}
          </select>
          <NumericInput
            aria-label="Risk percent"
            min={0.1}
            max={5}
            step={0.1}
            value={riskPct}
            onValueChange={setRiskPct}
            className="w-20 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
          />
          <button
            type="button"
            disabled={loading}
            onClick={() => void runTest()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" /> {loading ? 'Running...' : 'Run Backtest'}
          </button>
        </div>
      </div>

      {error && <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">{error}</div>}

      {summary && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-3">
              <div className="text-xs text-slate-400">Final Balance</div>
              <div className="mt-1 text-lg font-bold text-white">${summary.finalBalance}</div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-3">
              <div className="text-xs text-slate-400">Total Trades</div>
              <div className="mt-1 text-lg font-bold text-white">{summary.totalTrades}</div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-3">
              <div className="text-xs text-slate-400">Win Rate</div>
              <div className="mt-1 text-lg font-bold text-emerald-400">{summary.winRate}%</div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-3">
              <div className="text-xs text-slate-400">Profit Factor</div>
              <div className="mt-1 text-lg font-bold text-amber-400">{summary.profitFactor}</div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-3">
              <div className="text-xs text-slate-400">Max Drawdown</div>
              <div className="mt-1 text-lg font-bold text-rose-400">{summary.maxDrawdownPct}%</div>
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900 p-4">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="py-2">Side</th>
                  <th className="py-2">Lots</th>
                  <th className="py-2">Entry</th>
                  <th className="py-2">Exit</th>
                  <th className="py-2">Reason</th>
                  <th className="py-2 text-right">PnL (USD)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {summary.trades.map((t, idx) => (
                  <tr key={idx}>
                    <td className="py-2 font-semibold">{t.side}</td>
                    <td className="py-2">{t.lots}</td>
                    <td className="py-2">{t.entryPrice.toFixed(2)}</td>
                    <td className="py-2">{t.exitPrice.toFixed(2)}</td>
                    <td className="py-2">{t.exitReason}</td>
                    <td className={`py-2 text-right font-semibold ${t.pnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      ${t.pnlUsd.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
