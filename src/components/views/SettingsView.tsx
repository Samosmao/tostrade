'use client';

import React, { useRef, useState } from 'react';
import {
  Settings,
  Radio,
  Sparkles,
  Database,
  Lock,
  Download,
  Upload,
  Trash2,
  RotateCcw,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { useMarketCandles, useRefreshMarketData } from '@/lib/hooks/useMarketData';
import { storageRepository } from '@/lib/storage/indexedDb';
import { ChartSeriesType, useAppStore } from '@/lib/store/useAppStore';
import { BUILTIN_STRATEGY_PRESETS } from '@/lib/strategies/presets';
import { V1_BROKER_INTEGRATIONS } from '@/types/architecture';
import { ProviderId, TIMEFRAMES, Timeframe } from '@/types/market';

export function SettingsView() {
  const {
    theme,
    setTheme,
    language,
    setLanguage,
    timezone,
    setTimezone,
    sidebarCollapsed,
    setSidebarCollapsed,
    activeTimeframe,
    setActiveTimeframe,
    chartType,
    setChartType,
    selectedStrategyId,
    setSelectedStrategyId,
    customStrategies,
    preferredProvider,
    allowDemoFallback,
    clearAllDrawings,
    clearSignalHistory,
    resetDefaultIndicators,
    resetApplicationState,
    hydrateFromStorage,
  } = useAppStore();

  const { data: marketData } = useMarketCandles({
    timeframe: activeTimeframe,
    preferredProvider,
    allowDemoFallback,
  });
  const refreshMarket = useRefreshMarketData();

  const [groqHealth, setGroqHealth] = useState<{
    configured: boolean;
    connected: boolean;
    model: string;
    mode: string;
    message: string;
  } | null>(null);
  const [testingGroq, setTestingGroq] = useState(false);
  const [storageStatus, setStorageStatus] = useState<string | null>(null);

  const importFileRef = useRef<HTMLInputElement | null>(null);

  const handleTestGroqConnectivity = async () => {
    setTestingGroq(true);
    try {
      const res = await fetch('/api/ai/health?test=true');
      if (res.ok) {
        const body = (await res.json()) as {
          configured: boolean;
          connected: boolean;
          model: string;
          mode: string;
          message: string;
        };
        setGroqHealth(body);
      }
    } finally {
      setTestingGroq(false);
    }
  };

  const handleExportWorkspace = async () => {
    const json = await storageRepository.exportWorkspaceJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tostrade-workspace-backup-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStorageStatus('Exported full IndexedDB workspace JSON successfully.');
  };

  const handleImportWorkspace = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const result = await storageRepository.importWorkspaceJson(text);
      await hydrateFromStorage();
      setStorageStatus(
        `Imported workspace: ${result.importedCounts.drawings} drawings, ${result.importedCounts.layouts} layouts, ${result.importedCounts.customStrategies} strategies.`
      );
    } catch {
      setStorageStatus('Failed to import workspace JSON: schema validation error.');
    } finally {
      e.target.value = '';
    }
  };

  const allStrategies = [...BUILTIN_STRATEGY_PRESETS, ...customStrategies];

  return (
    <div className="space-y-6 text-xs">
      {/* Header */}
      <div className="gv-workflow-head p-5 shadow-xs">
        <h1 className="gv-workflow-title text-navy-900 dark:text-white flex items-center gap-2">
          <Settings className="h-5 w-5 text-amber-500" />
          <span>Platform Settings, Diagnostics &amp; Broker Roadmap</span>
        </h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Configure general preferences, chart defaults, Twelve Data market status, Groq AI connectivity, IndexedDB persistence, and inspect the Version 4 Broker roadmap.
        </p>
      </div>

      {/* Grid of Settings Cards */}
      <nav className="gv-settings-nav" aria-label="Settings sections">
        <a href="#settings-appearance">Appearance</a>
        <a href="#settings-defaults">Chart defaults</a>
        <a href="#settings-providers">Market providers</a>
        <a href="#settings-ai">AI service</a>
        <a href="#settings-workspace">Workspace data</a>
        <a href="#settings-broker">Broker safety</a>
      </nav>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* 1. General & Appearance */}
        <div className="gv-panel p-5 shadow-xs space-y-4">
          <h2 id="settings-appearance" className="text-sm font-bold text-navy-900 dark:text-white border-b border-slate-200 dark:border-slate-800 pb-2">
            General &amp; Appearance
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Interface &amp; AI Language
              </label>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value as 'en' | 'km')}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              >
                <option value="en">English (EN)</option>
                <option value="km">ភាសាខ្មែរ / Khmer (KM)</option>
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Display Timezone
              </label>
              <select
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              >
                <option value="UTC">UTC (Institutional Standard)</option>
                <option value="Asia/Phnom_Penh">Asia/Phnom_Penh (UTC+7)</option>
                <option value="Europe/London">Europe/London</option>
                <option value="America/New_York">America/New_York</option>
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Color Theme
              </label>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setTheme('light')}
                  className={`flex-1 py-2 rounded-lg border font-bold ${
                    theme === 'light'
                      ? 'bg-navy-900 text-amber-400 border-navy-900'
                      : 'border-slate-300 dark:border-slate-700'
                  }`}
                >
                  Classic Light
                </button>
                <button
                  type="button"
                  onClick={() => setTheme('dark')}
                  className={`flex-1 py-2 rounded-lg border font-bold ${
                    theme === 'dark'
                      ? 'bg-amber-500 text-navy-950 border-amber-500'
                      : 'border-slate-300 dark:border-slate-700'
                  }`}
                >
                  Terminal Dark
                </button>
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Desktop Sidebar Layout
              </label>
              <button
                type="button"
                onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
                className="w-full py-2 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-semibold"
              >
                {sidebarCollapsed ? 'Compact Icon Sidebar' : 'Expanded Full Sidebar'}
              </button>
            </div>
          </div>
        </div>

        {/* 2. Chart & Strategy Defaults */}
        <div className="gv-panel p-5 shadow-xs space-y-4">
          <h2 id="settings-defaults" className="text-sm font-bold text-navy-900 dark:text-white border-b border-slate-200 dark:border-slate-800 pb-2">
            Chart &amp; Strategy Defaults
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Default Timeframe
              </label>
              <select
                value={activeTimeframe}
                onChange={(e) => setActiveTimeframe(e.target.value as Timeframe)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              >
                {TIMEFRAMES.map((tf) => (
                  <option key={tf} value={tf}>
                    {tf}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Default Series Style
              </label>
              <select
                value={chartType}
                onChange={(e) => setChartType(e.target.value as ChartSeriesType)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              >
                <option value="candlestick">Candlestick</option>
                <option value="bars">OHLC Bars</option>
                <option value="line">Line</option>
                <option value="area">Area</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Default Active Trading Strategy
              </label>
              <select
                value={selectedStrategyId}
                onChange={(e) => setSelectedStrategyId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              >
                {allStrategies.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* 3. Market Data & Smart Multi-API Fallback */}
        <div className="gv-panel p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2">
            <h2 id="settings-providers" className="text-sm font-bold text-navy-900 dark:text-white flex items-center gap-2">
              <Radio className="h-4 w-4 text-amber-500" />
              <span>Authoritative Market Data</span>
            </h2>
            <button
              type="button"
              onClick={() => void refreshMarket(activeTimeframe)}
              className="px-2.5 py-1 rounded bg-navy-900 text-amber-400 font-semibold text-[11px]"
            >
              Run Health Check
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Preferred Primary Provider
              </label>
              <select
                value="twelvedata" disabled
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              >
                <option value="twelvedata">1. Twelve Data (Primary)</option>
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Unconfigured API Key Behavior
              </label>
              <button
                type="button"
                disabled
                className={`w-full py-2 px-3 rounded-lg border font-bold ${
                  allowDemoFallback
                    ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-300'
                    : 'bg-red-50 dark:bg-red-950/60 border-red-300 text-red-800 dark:text-red-300'
                }`}
              >
                Strict Live-Only — No simulated prices
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            {(marketData?.providerHealth ?? []).map((ph) => (
              <div
                key={ph.id}
                className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between"
              >
                <div>
                  <span className="font-bold text-slate-900 dark:text-white">
                    #{ph.priority} {ph.name}
                  </span>
                  <div className="text-[11px] text-slate-500">
                    Circuit: <strong>{ph.circuitState}</strong> • Failures: {ph.consecutiveFailures} •{' '}
                    {ph.latencyMs !== null ? `${ph.latencyMs}ms` : 'Not probed'}
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                    ph.configured
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                      : 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
                  }`}
                >
                  {ph.configured ? 'CONFIGURED' : 'KEY MISSING'}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* 4. Groq AI Configuration & Connectivity Test */}
        <div className="gv-panel p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2">
            <h2 id="settings-ai" className="text-sm font-bold text-navy-900 dark:text-white flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-amber-500" />
              <span>Groq AI Service &amp; Connectivity</span>
            </h2>
            <button
              type="button"
              onClick={() => void handleTestGroqConnectivity()}
              disabled={testingGroq}
              className="px-3 py-1 rounded bg-amber-500 hover:bg-amber-600 text-navy-950 font-bold text-[11px] disabled:opacity-50"
            >
              {testingGroq ? 'Testing...' : 'Test Groq Connection'}
            </button>
          </div>

          <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
            Groq API credentials (<code className="font-mono">GROQ_API_KEY</code> and{' '}
            <code className="font-mono">GROQ_MODEL</code>) are stored strictly on the server.
            Analysis requests are rate-limited and require owner session authentication.
          </p>

          {groqHealth && (
            <div
              className={`p-3 rounded-lg border ${
                groqHealth.connected
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200'
                  : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200'
              }`}
            >
              <div className="font-bold flex items-center gap-1.5">
                {groqHealth.connected ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                ) : (
                  <AlertCircle className="h-4 w-4 text-amber-600" />
                )}
                <span>
                  Model: {groqHealth.model} ({groqHealth.mode})
                </span>
              </div>
              <div className="mt-1 text-[11px]">{groqHealth.message}</div>
            </div>
          )}
        </div>
      </div>

      {/* 5. Storage Management (IndexedDB Backup, Restore, Reset) */}
      <div className="gv-panel p-5 shadow-xs space-y-4">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2">
          <h2 id="settings-workspace" className="text-sm font-bold text-navy-900 dark:text-white flex items-center gap-2">
            <Database className="h-4 w-4 text-amber-500" />
            <span>IndexedDB Storage &amp; Workspace Portability</span>
          </h2>
          <span className="text-[11px] font-mono text-slate-500">
            Repository: IndexedDbStorageRepository (v2)
          </span>
        </div>

        {storageStatus && (
          <div className="p-3 rounded-lg bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-900 text-blue-800 dark:text-blue-200">
            {storageStatus}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void handleExportWorkspace()}
            className="px-3.5 py-2 rounded-lg bg-navy-900 text-amber-400 font-semibold flex items-center gap-1.5"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export Full Workspace JSON</span>
          </button>

          <button
            type="button"
            onClick={() => importFileRef.current?.click()}
            className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold flex items-center gap-1.5"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Import Workspace JSON</span>
          </button>
          <input
            ref={importFileRef}
            type="file"
            accept=".json"
            onChange={(e) => void handleImportWorkspace(e)}
            className="hidden"
          />

          <button
            type="button"
            onClick={() => void clearAllDrawings()}
            className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold flex items-center gap-1.5 text-slate-700 dark:text-slate-300"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Clear Drawings</span>
          </button>

          <button
            type="button"
            onClick={() => void clearSignalHistory()}
            className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold flex items-center gap-1.5 text-slate-700 dark:text-slate-300"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Clear Signal History</span>
          </button>

          <button
            type="button"
            onClick={resetDefaultIndicators}
            className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold flex items-center gap-1.5 text-slate-700 dark:text-slate-300"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset Indicators</span>
          </button>

          <button
            type="button"
            onClick={() => void resetApplicationState()}
            className="px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold flex items-center gap-1.5"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset Entire Application</span>
          </button>
        </div>
      </div>

      {/* 6. Broker Integration — Coming Soon (Section 17) */}
      <div className="bg-white dark:bg-slate-900 border-2 border-amber-400/60 dark:border-amber-600/50 rounded-xl p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-lg bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-600 dark:text-amber-400">
              <Lock className="h-4 w-4" />
            </div>
            <div>
              <h2 id="settings-broker" className="text-sm font-bold text-navy-900 dark:text-white flex items-center gap-2">
                <span>Broker Integration — Coming Soon</span>
                <span className="px-2 py-0.5 text-[10px] font-extrabold bg-amber-500 text-navy-950 rounded uppercase">
                  COMING SOON (V4 ROADMAP)
                </span>
              </h2>
              <p className="text-xs text-slate-500">
                All automatic trading, broker credential collection, and order execution functions are strictly disabled in Version 1.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 font-bold">
            <ShieldCheck className="h-4 w-4" />
            <span>Auto-Trading: HARD DISABLED</span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {V1_BROKER_INTEGRATIONS.map((broker) => (
            <div
              key={broker.brokerId}
              className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex flex-col justify-between space-y-3"
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm text-navy-900 dark:text-white">
                    {broker.name}
                  </span>
                  <span className="px-2 py-0.5 text-[10px] font-bold bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 rounded">
                    Coming Soon
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
                  {broker.description}
                </p>
              </div>

              <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between text-[11px] text-slate-500">
                <span>Target: v{broker.targetReleaseVersion}</span>
                <button
                  type="button"
                  disabled
                  className="px-2.5 py-1 rounded bg-slate-200 dark:bg-slate-700 text-slate-500 dark:text-slate-400 font-semibold cursor-not-allowed"
                >
                  Execution Disabled in V1
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
