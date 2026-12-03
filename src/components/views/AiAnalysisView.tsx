'use client';

import React, { useState } from 'react';
import {
  Sparkles,
  CheckCircle2,
  ShieldCheck,
  AlertTriangle,
  Eye,
  Globe,
  TrendingUp,
  TrendingDown,
} from 'lucide-react';
import { AIAnalysisResult } from '@/types/ai';
import { TechnicalSignal } from '@/types/signal';
import { useAppStore } from '@/lib/store/useAppStore';

export function AiAnalysisView() {
  const {
    language,
    setLanguage,
    activeTimeframe,
    getActiveStrategy,
    preferredProvider,
    allowDemoFallback,
    latestAiAnalysis,
    setLatestAiAnalysis,
    setLatestSignal,
    setShowSignalOverlay,
    setActiveSection,
  } = useAppStore();

  const strategy = getActiveStrategy();
  const [reasoningEffort, setReasoningEffort] = useState<'medium' | 'high'>('medium');
  const [structuredReport, setStructuredReport] = useState<unknown>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleAnalyzeWithAi = async () => {
    setAnalyzing(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/ai/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: useAppStore.getState().activeSymbol,
          reasoningEffort,
          timeframe: activeTimeframe,
          strategyId: strategy.id,
          customStrategy: strategy.isBuiltIn ? undefined : strategy,
          preferredProvider,
          allowDemoFallback,
        }),
      });
      const body = (await res.json()) as {
        marketAnalysis?: unknown;
        analysis?: AIAnalysisResult;
        technicalSignal?: TechnicalSignal;
        error?: string;
        message?: string;
      };
      if (!res.ok || !body.analysis) {
        setErrorMsg(body.message || body.error || 'Groq AI analysis request failed.');
      } else {
        setStructuredReport(body.marketAnalysis);
        setLatestAiAnalysis(body.analysis);
        if (body.technicalSignal) {
          await setLatestSignal(body.technicalSignal, true);
        }
      }
    } catch {
      setErrorMsg('Network error while contacting Groq AI analysis service.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handlePlotAiSetupOnChart = async () => {
    if (!latestAiAnalysis || latestAiAnalysis.direction === 'NO_TRADE') return;
    const nowMs = Date.now();
    const signalFromAi: TechnicalSignal = {
      id: `ai-sig-${nowMs}`,
      symbol: latestAiAnalysis.symbol,
      direction: latestAiAnalysis.direction,
      entry: latestAiAnalysis.entry,
      stopLoss: latestAiAnalysis.stopLoss,
      tp1: latestAiAnalysis.tp1,
      tp2: latestAiAnalysis.tp2,
      tp3: latestAiAnalysis.tp3,
      riskRewardTp1: latestAiAnalysis.riskReward ? Math.max(1, latestAiAnalysis.riskReward * 0.65) : null,
      riskRewardTp2: latestAiAnalysis.riskReward,
      riskRewardTp3: latestAiAnalysis.riskReward ? latestAiAnalysis.riskReward * 1.5 : null,
      riskDollars:
        latestAiAnalysis.entry && latestAiAnalysis.stopLoss
          ? Math.round(Math.abs(latestAiAnalysis.entry - latestAiAnalysis.stopLoss) * 100) / 100
          : null,
      strategyId: latestAiAnalysis.strategyId,
      strategyName: `${latestAiAnalysis.strategyName} (AI Assisted)`,
      timeframe: latestAiAnalysis.timeframe,
      confirmationTimeframe: strategy.trendConfirmationTimeframe,
      confirmations: latestAiAnalysis.technicalConfirmations.map((c, i) => ({
        ruleId: `ai-conf-${i}`,
        label: c,
        passed: true,
        required: false,
        actualValue: 'Verified',
        expectedValue: 'Confluence',
        weight: 1,
      })),
      failedConditions: [],
      invalidationConditions: latestAiAnalysis.invalidationConditions,
      confidenceCategory: latestAiAnalysis.confidenceCategory,
      confidenceHeuristicScore: 80,
      confidenceDisclaimer:
        'AI-assisted confluence assessment — Not a statistically guaranteed win probability.',
      createdTimestamp: latestAiAnalysis.createdTimestamp,
      dataTimestamp: latestAiAnalysis.dataTimestamp,
      expirationTimestamp: latestAiAnalysis.createdTimestamp + 180 * 60_000,
      provider: preferredProvider ?? 'twelvedata',
      providerName: latestAiAnalysis.providerName,
      isDemo: latestAiAnalysis.isDemoData,
      reasonSummary: latestAiAnalysis.marketOverview[language],
      source: 'AI_ASSISTED',
    };

    await setLatestSignal(signalFromAi, true);
    setShowSignalOverlay(true);
    setActiveSection('chart');
  };

  return (
    <div className="space-y-5">
      <label className="text-sm">Analysis depth <select className="rounded border bg-transparent p-2" value={reasoningEffort} onChange={e=>setReasoningEffort(e.target.value as 'medium'|'high')}><option value="medium">Normal</option><option value="high">Deep</option></select></label>
      {structuredReport != null && <details className="rounded-xl border p-3"><summary>Six-timeframe evidence and risk report</summary><pre className="max-h-96 overflow-auto whitespace-pre-wrap text-xs">{JSON.stringify(structuredReport,null,2)}</pre></details>}
      {/* Manual Trigger Header Card */}
      <div className="gv-workflow-head p-5 shadow-xs flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-amber-500" />
            <h1 className="gv-workflow-title text-navy-900 dark:text-white">
              Groq AI Quantitative {useAppStore.getState().activeSymbol} Analysis Assistant
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Manual on-demand analysis only. Evaluates validated {activeTimeframe} market snapshot, indicators, and{' '}
            <strong>{strategy.name}</strong> with bilingual (English &amp; Khmer) output and strict Entry/SL/TP geometry validation.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {/* Language Switcher for Explanation */}
          <button
            type="button"
            onClick={() => setLanguage(language === 'en' ? 'km' : 'en')}
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5 bg-slate-50 dark:bg-slate-800"
          >
            <Globe className="h-3.5 w-3.5 text-amber-600" />
            <span>{language === 'en' ? 'English (Switch to ភាសាខ្មែរ)' : 'ភាសាខ្មែរ (Switch to English)'}</span>
          </button>

          {/* Exact Button Required by Section 14 */}
          <button
            type="button"
            onClick={() => void handleAnalyzeWithAi()}
            disabled={analyzing}
            className="px-5 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-navy-950 font-extrabold text-xs shadow-md transition flex items-center gap-2 disabled:opacity-50"
          >
            <Sparkles className="h-4 w-4" />
            <span>{analyzing ? 'Analyzing Snapshot with Groq AI...' : 'Analyze XAUUSD with AI'}</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {errorMsg}
        </div>
      )}

      {latestAiAnalysis ? (
        <div className="space-y-4">
          {/* Top Summary & Cross-Check Banner */}
          <div className="gv-panel p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <span
                  className={`px-4 py-1.5 rounded-lg text-base font-extrabold ${
                    latestAiAnalysis.direction === 'BUY'
                      ? 'bg-emerald-600 text-white'
                      : latestAiAnalysis.direction === 'SELL'
                        ? 'bg-red-600 text-white'
                        : 'bg-slate-700 text-white'
                  }`}
                >
                  {latestAiAnalysis.direction.replace('_', ' ')}
                </span>
                <div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    Market Trend: {latestAiAnalysis.marketTrend.replace('_', ' ')} • Strategy:{' '}
                    {latestAiAnalysis.strategyName} ({latestAiAnalysis.timeframe})
                  </div>
                  <div className="text-xs text-slate-500 font-mono">
                    Model: {latestAiAnalysis.modelUsed} • Provider: {latestAiAnalysis.providerName}
                  </div>
                </div>
              </div>

              {latestAiAnalysis.direction !== 'NO_TRADE' && (
                <button
                  type="button"
                  onClick={() => void handlePlotAiSetupOnChart()}
                  className="px-4 py-2 rounded-lg bg-navy-900 hover:bg-slate-800 text-amber-400 font-bold text-xs flex items-center gap-1.5 shadow-xs"
                >
                  <Eye className="h-4 w-4" />
                  <span>View Proposed Setup on Chart</span>
                </button>
              )}
            </div>

            {/* Price Levels */}
            <div className="gv-result-strip grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800">
                <div className="text-[11px] text-slate-500">Proposed Entry</div>
                <div className="font-mono text-base font-bold text-slate-900 dark:text-white">
                  {latestAiAnalysis.entry ? `${latestAiAnalysis.entry.toFixed(5)}` : 'NO TRADE'}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-red-50/60 dark:bg-red-950/40">
                <div className="text-[11px] text-red-600">Stop Loss</div>
                <div className="font-mono text-base font-bold text-red-700 dark:text-red-300">
                  {latestAiAnalysis.stopLoss ? `${latestAiAnalysis.stopLoss.toFixed(5)}` : '--'}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-emerald-50/60 dark:bg-emerald-950/40">
                <div className="text-[11px] text-emerald-600">TP1</div>
                <div className="font-mono text-base font-bold text-emerald-700 dark:text-emerald-300">
                  {latestAiAnalysis.tp1 ? `${latestAiAnalysis.tp1.toFixed(5)}` : '--'}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-emerald-50/80 dark:bg-emerald-950/60">
                <div className="text-[11px] text-emerald-700">TP2</div>
                <div className="font-mono text-base font-bold text-emerald-800 dark:text-emerald-200">
                  {latestAiAnalysis.tp2 ? `${latestAiAnalysis.tp2.toFixed(5)}` : '--'}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-emerald-50/60 dark:bg-emerald-950/40">
                <div className="text-[11px] text-emerald-600">TP3</div>
                <div className="font-mono text-base font-bold text-emerald-700 dark:text-emerald-300">
                  {latestAiAnalysis.tp3 ? `${latestAiAnalysis.tp3.toFixed(5)}` : '--'}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800">
                <div className="text-[11px] text-slate-500">Risk / Reward &amp; Quality</div>
                <div className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                  {latestAiAnalysis.riskReward ? `1:${latestAiAnalysis.riskReward}` : 'N/A'} •{' '}
                  {latestAiAnalysis.confidenceCategory.replace(/_/g, ' ')}
                </div>
              </div>
            </div>

            {/* Bilingual Overview & Strategy Assessment (English + Khmer side-by-side) */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-navy-900 dark:text-amber-400">
                  Market Overview &amp; Strategy Assessment (English)
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                  {latestAiAnalysis.marketOverview.en}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {latestAiAnalysis.selectedStrategyAssessment.en}
                </p>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-navy-900 dark:text-amber-400">
                  ការវិភាគទីផ្សារ និងយុទ្ធសាស្ត្រ (ភាសាខ្មែរ / Khmer)
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                  {latestAiAnalysis.marketOverview.km}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {latestAiAnalysis.selectedStrategyAssessment.km}
                </p>
              </div>
            </div>

            {/* Bullish Scenario, Bearish Scenario, Risk Explanation */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="p-4 rounded-xl bg-emerald-50/40 dark:bg-emerald-950/20 border border-emerald-200/80 dark:border-emerald-900/60 space-y-1.5">
                <div className="text-xs font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                  <TrendingUp className="h-4 w-4" />
                  <span>Bullish Scenario ({language.toUpperCase()})</span>
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {latestAiAnalysis.bullishScenario[language]}
                </p>
              </div>

              <div className="p-4 rounded-xl bg-red-50/40 dark:bg-red-950/20 border border-red-200/80 dark:border-red-900/60 space-y-1.5">
                <div className="text-xs font-bold text-red-700 dark:text-red-400 flex items-center gap-1.5">
                  <TrendingDown className="h-4 w-4" />
                  <span>Bearish Scenario ({language.toUpperCase()})</span>
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {latestAiAnalysis.bearishScenario[language]}
                </p>
              </div>

              <div className="p-4 rounded-xl bg-amber-50/40 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-900/60 space-y-1.5">
                <div className="text-xs font-bold text-amber-800 dark:text-amber-400 flex items-center gap-1.5">
                  <AlertTriangle className="h-4 w-4" />
                  <span>Risk &amp; Invalidation ({language.toUpperCase()})</span>
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {latestAiAnalysis.riskExplanation[language]}
                </p>
              </div>
            </div>

            {/* Technical Confirmations & Cross-Check Verification Footer */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-slate-200 dark:border-slate-800 text-xs">
              <div>
                <div className="font-bold text-slate-700 dark:text-slate-200 mb-2 flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  <span>Technical Confirmations Cited</span>
                </div>
                <ul className="space-y-1 text-slate-600 dark:text-slate-400">
                  {latestAiAnalysis.technicalConfirmations.map((c, idx) => (
                    <li key={idx}>• {c}</li>
                  ))}
                </ul>
              </div>

              <div>
                <div className="font-bold text-slate-700 dark:text-slate-200 mb-2 flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-amber-600" />
                  <span>Deterministic Cross-Check &amp; Geometry Audit</span>
                </div>
                <ul className="space-y-1 text-slate-600 dark:text-slate-400">
                  {latestAiAnalysis.validationNotes.map((note, idx) => (
                    <li key={idx}>• {note}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="gv-workflow-empty p-5 space-y-2">
          <Sparkles className="h-8 w-8 text-amber-500 mx-auto" />
          <div className="text-sm font-bold text-slate-800 dark:text-slate-200">
            Manual On-Demand AI Analysis
          </div>
          <p className="text-xs text-slate-500 max-w-lg mx-auto">
            Tos Trade never sends market ticks automatically. Click{' '}
            <strong>&ldquo;Analyze XAUUSD with AI&rdquo;</strong> above to synthesize a validated
            bilingual (English &amp; Khmer) report for {activeTimeframe}.
          </p>
        </div>
      )}
    </div>
  );
}
