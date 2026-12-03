'use client';

import React from 'react';
import {
  Compass,
  Layers,
  Activity,
  ShieldCheck,
  Radio,
} from 'lucide-react';
import { useMarketCandles, useMarketInsights } from '@/lib/hooks/useMarketData';
import { useAppStore } from '@/lib/store/useAppStore';

export function MarketInsightsView() {
  const {
    activeTimeframe,
    preferredProvider,
    allowDemoFallback,
    getActiveStrategy,
  } = useAppStore();

  const strategy = getActiveStrategy();
  const { data: candleData } = useMarketCandles({
    timeframe: activeTimeframe,
    preferredProvider,
    allowDemoFallback,
  });
  const { data: insights } = useMarketInsights(allowDemoFallback);

  const ind = candleData?.indicators;
  const s = ind?.summary;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="gv-workflow-head p-5 shadow-xs flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="gv-workflow-title text-navy-900 dark:text-white flex items-center gap-2">
            <Compass className="h-5 w-5 text-amber-500" />
            <span>{useAppStore.getState().activeSymbol} Quantitative Market Insights &amp; Structure Telemetry</span>
            {(insights?.isDemo || candleData?.isDemo) && (
              <span className="px-2 py-0.5 text-[10px] font-bold bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800 rounded uppercase">
                DEMO / SIMULATED FEED
              </span>
            )}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Deterministic mathematical calculations across multi-timeframe trend alignment, momentum, ATR volatility, S/R clusters, and ICT/SMC structure.
          </p>
        </div>

        {insights?.confluenceSummary && (
          <div className="px-3.5 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
            <span className="text-slate-500 mr-2">Multi-TF Confluence:</span>
            <strong className="text-navy-900 dark:text-amber-400">
              {insights.confluenceSummary.dominantBias.replace('_', ' ')} (
              {insights.confluenceSummary.bullishTimeframes} Bull /{' '}
              {insights.confluenceSummary.bearishTimeframes} Bear)
            </strong>
          </div>
        )}
      </div>

      {/* Multi-Timeframe Trend Matrix (M5, M15, M30, H1, H4, D1) */}
      <div className="gv-panel shadow-xs overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
            Multi-Timeframe Trend, Momentum &amp; Volatility Matrix
          </h2>
          <span className="text-[11px] text-slate-500 font-mono">
            Provider: {insights?.providerName ?? candleData?.providerName ?? '--'}
          </span>
        </div>

        <div className="gv-tabular overflow-x-auto" tabIndex={0} role="region" aria-label="Financial data table">
          <table className="gv-ledger-table w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 bg-slate-50/50 dark:bg-slate-900">
                <th className="py-2.5 px-3">Timeframe</th>
                <th className="py-2.5 px-3">Close</th>
                <th className="py-2.5 px-3">Trend Bias</th>
                <th className="py-2.5 px-3">EMA Alignment</th>
                <th className="py-2.5 px-3">RSI (14)</th>
                <th className="py-2.5 px-3">MACD Hist</th>
                <th className="py-2.5 px-3">ADX (14)</th>
                <th className="py-2.5 px-3">ATR (14)</th>
                <th className="py-2.5 px-3">Volatility</th>
                <th className="py-2.5 px-3">Support / Resistance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono">
              {(insights?.matrix ?? []).map((row) => (
                <tr key={row.timeframe} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                  <td className="py-2.5 px-3 font-bold text-navy-900 dark:text-amber-400">
                    {row.timeframe}
                  </td>
                  <td className="py-2.5 px-3 font-bold">${row.close.toFixed(2)}</td>
                  <td className="py-2.5 px-3 font-sans">
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                        row.trendBias.includes('BULLISH')
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : row.trendBias.includes('BEARISH')
                            ? 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                            : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                      }`}
                    >
                      {row.trendBias.replace('_', ' ')}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 font-sans text-[11px]">
                    {row.emaAlignment.replace('_', ' ')}
                  </td>
                  <td className="py-2.5 px-3">{row.rsi14?.toFixed(1) ?? '--'}</td>
                  <td
                    className={`py-2.5 px-3 ${
                      (row.macdHistogram ?? 0) >= 0 ? 'text-emerald-600' : 'text-red-600'
                    }`}
                  >
                    {row.macdHistogram !== null
                      ? `${row.macdHistogram >= 0 ? '+' : ''}${row.macdHistogram.toFixed(2)}`
                      : '--'}
                  </td>
                  <td className="py-2.5 px-3">{row.adx14?.toFixed(1) ?? '--'}</td>
                  <td className="py-2.5 px-3">${row.atr14?.toFixed(2) ?? '--'}</td>
                  <td className="py-2.5 px-3 font-sans text-[11px]">{row.volatilityRegime}</td>
                  <td className="py-2.5 px-3 text-[11px]">
                    S: {row.nearestSupport ? `$${row.nearestSupport.toFixed(2)}` : '--'} | R:{' '}
                    {row.nearestResistance ? `$${row.nearestResistance.toFixed(2)}` : '--'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Detailed Primary Timeframe Telemetry Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
        {/* EMA & Trend Stack */}
        <div className="gv-panel p-4 shadow-xs space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
              EMA Alignment ({activeTimeframe})
            </h3>
            <Activity className="h-4 w-4 text-amber-500" />
          </div>
          <div className="space-y-1.5 font-mono">
            <div className="flex justify-between p-2 rounded bg-slate-50 dark:bg-slate-800/60">
              <span>EMA 9 (Fast):</span>
              <strong>${s?.ema9?.toFixed(2) ?? '--'}</strong>
            </div>
            <div className="flex justify-between p-2 rounded bg-slate-50 dark:bg-slate-800/60">
              <span>EMA 21 (Pullback):</span>
              <strong>${s?.ema21?.toFixed(2) ?? '--'}</strong>
            </div>
            <div className="flex justify-between p-2 rounded bg-slate-50 dark:bg-slate-800/60">
              <span>EMA 50 (Institutional):</span>
              <strong>${s?.ema50?.toFixed(2) ?? '--'}</strong>
            </div>
            <div className="flex justify-between p-2 rounded bg-slate-50 dark:bg-slate-800/60">
              <span>EMA 100:</span>
              <strong>${s?.ema100?.toFixed(2) ?? '--'}</strong>
            </div>
            <div className="flex justify-between p-2 rounded bg-slate-50 dark:bg-slate-800/60">
              <span>EMA 200 (Macro):</span>
              <strong>${s?.ema200?.toFixed(2) ?? '--'}</strong>
            </div>
          </div>
        </div>

        {/* Market Structure (BOS / CHoCH, Order Blocks, Fair Value Gaps) */}
        <div className="gv-panel p-4 shadow-xs space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
              Market Structure &amp; Liquidity ({activeTimeframe})
            </h3>
            <Layers className="h-4 w-4 text-blue-600" />
          </div>
          <div className="space-y-2">
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60">
              <div className="text-[11px] text-slate-500">Structure Regime</div>
              <div className="font-bold text-slate-900 dark:text-white">
                {s?.marketStructureTrend.replace(/_/g, ' ') ?? '--'}
              </div>
            </div>

            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60">
              <div className="text-[11px] text-slate-500 mb-1">Recent BOS / CHoCH Events</div>
              {(ind?.structureBreaks ?? []).slice(-3).map((b, idx) => (
                <div key={idx} className="font-mono text-[11px] flex justify-between">
                  <span
                    className={
                      b.direction === 'BULLISH' ? 'text-emerald-600 font-bold' : 'text-red-600 font-bold'
                    }
                  >
                    {b.direction} {b.type}
                  </span>
                  <span>Level: ${b.level.toFixed(2)}</span>
                </div>
              ))}
            </div>

            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60">
              <div className="text-[11px] text-slate-500 mb-1">
                Active Order Blocks ({ind?.orderBlocks.filter((o) => !o.mitigated).length ?? 0}) &amp; FVGs (
                {ind?.fairValueGaps.filter((f) => !f.mitigated).length ?? 0})
              </div>
              {(ind?.orderBlocks ?? [])
                .filter((o) => !o.mitigated)
                .slice(-2)
                .map((ob) => (
                  <div key={ob.id} className="font-mono text-[11px]">
                    {ob.direction} OB: ${ob.bottom.toFixed(2)} – ${ob.top.toFixed(2)}
                  </div>
                ))}
            </div>
          </div>
        </div>

        {/* Active Strategy & Provider Status */}
        <div className="gv-panel p-4 shadow-xs space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
              Active Strategy &amp; Data Freshness
            </h3>
            <Radio className="h-4 w-4 text-emerald-600" />
          </div>

          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 space-y-1">
            <div className="font-bold text-slate-900 dark:text-white">{strategy.name}</div>
            <p className="text-[11px] text-slate-500">{strategy.description}</p>
            <div className="text-[11px] font-mono text-amber-600 pt-1">
              SL Method: {strategy.stopLossMethod} • Min R:R 1:{strategy.minRiskReward}
            </div>
          </div>

          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 space-y-1">
            <div className="flex items-center gap-1.5 font-bold text-slate-800 dark:text-slate-200">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              <span>Feed: {candleData?.providerName ?? '--'}</span>
            </div>
            <div className="text-[11px] text-slate-500">
              Freshness: <strong>{candleData?.quote.freshnessStatus ?? '--'}</strong> • Session:{' '}
              {candleData?.marketStatus.sessionName ?? '--'}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
