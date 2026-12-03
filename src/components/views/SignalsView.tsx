'use client';

import React, { useState } from 'react';
import {
  Crosshair,
  Play,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Eye,
  Copy,
  Check,
  Trash2,
  ShieldAlert,
} from 'lucide-react';
import { UI_TRANSLATIONS } from '@/lib/i18n/translations';
import { useAppStore } from '@/lib/store/useAppStore';
import { BUILTIN_STRATEGY_PRESETS } from '@/lib/strategies/presets';
import { TIMEFRAMES, Timeframe } from '@/types/market';
import { TechnicalSignal } from '@/types/signal';

export function SignalsView() {
  const {
    language,
    activeTimeframe,
    setActiveTimeframe,
    selectedStrategyId,
    setSelectedStrategyId,
    customStrategies,
    getActiveStrategy,
    latestSignal,
    setLatestSignal,
    showSignalOverlay,
    setShowSignalOverlay,
    preferredProvider,
    allowDemoFallback,
    setActiveSection,
  } = useAppStore();

  const t = UI_TRANSLATIONS[language].signals;
  const strategy = getActiveStrategy();
  const allStrategies = [...BUILTIN_STRATEGY_PRESETS, ...customStrategies];

  const [evaluating, setEvaluating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const handleEvaluate = async () => {
    setEvaluating(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/signals/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: useAppStore.getState().activeSymbol,
          timeframe: activeTimeframe,
          strategyId: strategy.id,
          customStrategy: strategy.isBuiltIn ? undefined : strategy,
          preferredProvider,
          allowDemoFallback,
        }),
      });
      const data = (await res.json()) as { signal?: TechnicalSignal; message?: string };
      if (!res.ok || !data.signal) {
        setErrorMsg(data.message || 'Signal evaluation failed.');
      } else {
        await setLatestSignal(data.signal, true);
      }
    } catch {
      setErrorMsg('Network error while evaluating technical signal.');
    } finally {
      setEvaluating(false);
    }
  };

  const handleCopySummary = async () => {
    if (!latestSignal) return;
    const text = `Tos Trade Technical Signal
Symbol: ${latestSignal.symbol} (${latestSignal.timeframe})
Strategy: ${latestSignal.strategyName}
Direction: ${latestSignal.direction}
Entry: ${latestSignal.entry ? `${latestSignal.entry.toFixed(5)}` : 'N/A'}
Stop Loss: ${latestSignal.stopLoss ? `${latestSignal.stopLoss.toFixed(5)}` : 'N/A'}
TP1: ${latestSignal.tp1 ? `${latestSignal.tp1.toFixed(5)}` : 'N/A'}
TP2: ${latestSignal.tp2 ? `${latestSignal.tp2.toFixed(5)}` : 'N/A'}
TP3: ${latestSignal.tp3 ? `${latestSignal.tp3.toFixed(5)}` : 'N/A'}
Risk/Reward (TP2): ${latestSignal.riskRewardTp2 ? `1:${latestSignal.riskRewardTp2}` : 'N/A'}
Heuristic Rating: ${latestSignal.confidenceCategory}
Provider: ${latestSignal.providerName}`;
    await navigator.clipboard?.writeText(text).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="space-y-5">
      {/* Control Header */}
      <div className="gv-workflow-head p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="gv-workflow-title text-navy-900 dark:text-white flex items-center gap-2">
              <Crosshair className="h-5 w-5 text-amber-500" />
              <span>Deterministic Technical Signal Engine</span>
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Evaluates trend, EMA stack, momentum, volatility, market structure, and R:R on confirmed candles. Never forces a trade.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void handleEvaluate()}
            disabled={evaluating}
            className="px-4 py-2.5 rounded-lg bg-navy-900 hover:bg-slate-800 text-amber-400 font-bold text-xs shadow transition flex items-center gap-2 disabled:opacity-50"
          >
            <Play className="h-4 w-4 fill-current" />
            <span>{evaluating ? 'Evaluating Strategy Conditions...' : t.evaluateSignal}</span>
          </button>
        </div>

        {/* Strategy & Timeframe Selectors */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-3 border-t border-slate-200 dark:border-slate-800 text-xs">
          <div>
            <label
              htmlFor="sig-strategy-select"
              className="block font-semibold text-slate-700 dark:text-slate-300 mb-1"
            >
              Active Strategy Setup (1 Active Per Analysis)
            </label>
            <select
              id="sig-strategy-select"
              value={selectedStrategyId}
              onChange={(e) => setSelectedStrategyId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-medium"
            >
              {allStrategies.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.isBuiltIn ? 'Preset' : 'Custom'})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Evaluation Timeframe
            </label>
            <div className="flex items-center gap-1 flex-wrap">
              {TIMEFRAMES.map((tf: Timeframe) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setActiveTimeframe(tf)}
                  className={`px-2.5 py-1.5 rounded-lg font-bold transition ${
                    activeTimeframe === tf
                      ? 'bg-navy-900 text-amber-400'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-slate-50 dark:bg-slate-800/60 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
            <div className="font-bold text-slate-800 dark:text-slate-200">{strategy.name}</div>
            <div className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">
              {strategy.description}
            </div>
            <div className="text-[10px] font-mono text-amber-700 dark:text-amber-400 mt-1">
              Min Confirmations: {strategy.minimumConfirmations} • Min R:R 1:{strategy.minRiskReward} • HTF: {strategy.trendConfirmationTimeframe}
            </div>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {errorMsg}
        </div>
      )}

      {/* Signal Result Display */}
      {latestSignal ? (
        <div className="space-y-4">
          {/* Top Signal Outcome Card */}
          <div className="gv-panel p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <span
                  className={`px-4 py-1.5 rounded-lg text-base font-extrabold tracking-wide ${
                    latestSignal.direction === 'BUY'
                      ? 'bg-emerald-600 text-white'
                      : latestSignal.direction === 'SELL'
                        ? 'bg-red-600 text-white'
                        : 'bg-slate-700 text-white'
                  }`}
                >
                  {latestSignal.direction.replace('_', ' ')}
                </span>
                <div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    {latestSignal.symbol} • {latestSignal.strategyName} ({latestSignal.timeframe})
                  </div>
                  <div className="text-xs text-slate-500">
                    {latestSignal.reasonSummary}
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center gap-2 flex-wrap text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setShowSignalOverlay(true);
                    setActiveSection('chart');
                  }}
                  className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-navy-950 font-bold flex items-center gap-1.5"
                >
                  <Eye className="h-3.5 w-3.5" />
                  <span>Focus on Chart</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowSignalOverlay(!showSignalOverlay)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold text-slate-700 dark:text-slate-200"
                >
                  {showSignalOverlay ? 'Hide Overlay' : 'Show Overlay'}
                </button>

                <button
                  type="button"
                  onClick={() => void handleCopySummary()}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1"
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  <span>{copied ? 'Copied' : 'Copy Summary'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => void setLatestSignal(null, false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-red-600"
                  title="Clear Signal"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Price Levels Grid (Entry, SL, TP1, TP2, TP3, Risk/Reward) */}
            <div className="gv-result-strip grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 py-4">
              <div className="p-3 rounded-lg bg-blue-50/70 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900">
                <div className="text-[11px] font-semibold text-blue-700 dark:text-blue-300">
                  {t.entryPrice}
                </div>
                <div className="font-mono text-lg font-bold text-slate-900 dark:text-white mt-0.5">
                  {latestSignal.entry !== null ? `${latestSignal.entry.toFixed(5)}` : 'NO TRADE'}
                </div>
              </div>

              <div className="p-3 rounded-lg bg-red-50/70 dark:bg-red-950/40 border border-red-200 dark:border-red-900">
                <div className="text-[11px] font-semibold text-red-700 dark:text-red-300">
                  {t.stopLoss}
                </div>
                <div className="font-mono text-lg font-bold text-red-700 dark:text-red-300 mt-0.5">
                  {latestSignal.stopLoss !== null ? `${latestSignal.stopLoss.toFixed(5)}` : '--'}
                </div>
                {latestSignal.riskDollars && (
                  <div className="text-[10px] font-mono text-red-600/80">
                    Risk (price units): {latestSignal.riskDollars.toFixed(5)}
                  </div>
                )}
              </div>

              <div className="p-3 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900">
                <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                  {t.takeProfit1}
                </div>
                <div className="font-mono text-lg font-bold text-emerald-700 dark:text-emerald-300 mt-0.5">
                  {latestSignal.tp1 !== null ? `${latestSignal.tp1.toFixed(5)}` : '--'}
                </div>
                {latestSignal.riskRewardTp1 && (
                  <div className="text-[10px] font-mono text-emerald-600">
                    1 : {latestSignal.riskRewardTp1} R:R
                  </div>
                )}
              </div>

              <div className="p-3 rounded-lg bg-emerald-50/90 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-800">
                <div className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-200">
                  {t.takeProfit2}
                </div>
                <div className="font-mono text-lg font-bold text-emerald-800 dark:text-emerald-200 mt-0.5">
                  {latestSignal.tp2 !== null ? `${latestSignal.tp2.toFixed(5)}` : '--'}
                </div>
                {latestSignal.riskRewardTp2 && (
                  <div className="text-[10px] font-mono text-emerald-700 dark:text-emerald-300 font-bold">
                    1 : {latestSignal.riskRewardTp2} R:R
                  </div>
                )}
              </div>

              <div className="p-3 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900">
                <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                  {t.takeProfit3}
                </div>
                <div className="font-mono text-lg font-bold text-emerald-700 dark:text-emerald-300 mt-0.5">
                  {latestSignal.tp3 !== null ? `${latestSignal.tp3.toFixed(5)}` : '--'}
                </div>
                {latestSignal.riskRewardTp3 && (
                  <div className="text-[10px] font-mono text-emerald-600">
                    1 : {latestSignal.riskRewardTp3} R:R
                  </div>
                )}
              </div>

              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                <div className="text-[11px] font-semibold text-slate-500">
                  Heuristic Quality Rating
                </div>
                <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                  {latestSignal.confidenceCategory.replace(/_/g, ' ')}
                </div>
                <div className="text-[10px] font-mono text-amber-600">
                  Score: {latestSignal.confidenceHeuristicScore}/100
                </div>
              </div>
            </div>

            {/* Metadata & Disclaimers */}
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
              <div className="flex items-center gap-1.5">
                <ShieldAlert className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                <span>{latestSignal.confidenceDisclaimer}</span>
              </div>
              <div className="font-mono">
                Provider: {latestSignal.providerName} • Candle Time:{' '}
                {new Date(latestSignal.dataTimestamp * 1000).toISOString().slice(0, 19)} UTC
              </div>
            </div>
          </div>

          {/* Passed Confirmations, Failed Conditions, Invalidation Conditions */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Confirmations */}
            <div className="gv-panel p-4 shadow-xs">
              <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5 mb-3">
                <CheckCircle2 className="h-4 w-4" />
                <span>
                  {t.confirmations} ({latestSignal.confirmations.length})
                </span>
              </h3>
              <div className="space-y-2 text-xs">
                {latestSignal.confirmations.length === 0 ? (
                  <p className="text-slate-500">No conditions passed.</p>
                ) : (
                  latestSignal.confirmations.map((c) => (
                    <div
                      key={c.ruleId}
                      className="p-2.5 rounded-lg bg-emerald-50/50 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900/60"
                    >
                      <div className="font-semibold text-slate-900 dark:text-white">{c.label}</div>
                      <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300 mt-0.5">
                        {c.actualValue}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Failed Conditions */}
            <div className="gv-panel p-4 shadow-xs">
              <h3 className="text-xs font-bold uppercase tracking-wider text-red-700 dark:text-red-400 flex items-center gap-1.5 mb-3">
                <XCircle className="h-4 w-4" />
                <span>
                  {t.failedConditions} ({latestSignal.failedConditions.length})
                </span>
              </h3>
              <div className="space-y-2 text-xs">
                {latestSignal.failedConditions.length === 0 ? (
                  <p className="text-emerald-600 font-medium">
                    All configured strategy conditions passed!
                  </p>
                ) : (
                  latestSignal.failedConditions.map((c) => (
                    <div
                      key={c.ruleId}
                      className="p-2.5 rounded-lg bg-red-50/50 dark:bg-red-950/30 border border-red-200/70 dark:border-red-900/60"
                    >
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {c.label} {c.required && <span className="text-red-600">(Required)</span>}
                      </div>
                      <div className="text-[11px] font-mono text-red-700 dark:text-red-300 mt-0.5">
                        Actual: {c.actualValue} | Expected: {c.expectedValue}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Invalidation Conditions */}
            <div className="gv-panel p-4 shadow-xs">
              <h3 className="text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400 flex items-center gap-1.5 mb-3">
                <AlertTriangle className="h-4 w-4" />
                <span>{t.invalidation}</span>
              </h3>
              <ul className="space-y-2 text-xs text-slate-700 dark:text-slate-300">
                {latestSignal.invalidationConditions.map((inv, idx) => (
                  <li
                    key={idx}
                    className="p-2.5 rounded-lg bg-amber-50/60 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-900/60"
                  >
                    {inv}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      ) : (
        <div className="gv-workflow-empty p-5 space-y-2">
          <Crosshair className="h-8 w-8 text-amber-500 mx-auto" />
          <div className="text-sm font-bold text-slate-800 dark:text-slate-200">
            Ready to Evaluate the Selected Instrument
          </div>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Click &ldquo;{t.evaluateSignal}&rdquo; above to run the deterministic strategy engine on
            confirmed {activeTimeframe} candles.
          </p>
        </div>
      )}
    </div>
  );
}
