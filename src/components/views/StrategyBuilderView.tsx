'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Sliders,
  Save,
  Copy,
  Trash2,
  Download,
  Upload,
  RotateCcw,
  Plus,
  CheckCircle2,
} from 'lucide-react';
import { BUILTIN_STRATEGY_PRESETS } from '@/lib/strategies/presets';
import { useAppStore } from '@/lib/store/useAppStore';
import { TIMEFRAMES, Timeframe } from '@/types/market';
import {
  ConditionMetric,
  ConditionMetricSchema,
  ConditionOperator,
  StopLossMethod,
  StrategyConditionRule,
  StrategyConfig,
  StrategyConfigSchema,
  TakeProfitMethod,
} from '@/types/strategy';

export function StrategyBuilderView() {
  const {
    selectedStrategyId,
    setSelectedStrategyId,
    customStrategies,
    saveCustomStrategy,
    deleteCustomStrategy,
    getActiveStrategy,
  } = useAppStore();

  const activeStrategy = getActiveStrategy();
  const [draft, setDraft] = useState<StrategyConfig>(() => structuredClone(activeStrategy));
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setDraft(structuredClone(activeStrategy));
  }, [selectedStrategyId, activeStrategy]);

  const allStrategies = [...BUILTIN_STRATEGY_PRESETS, ...customStrategies];

  const handleSaveAsCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    const isEditingExistingCustom = !draft.isBuiltIn && customStrategies.some((c) => c.id === draft.id);
    const toSave: StrategyConfig = {
      ...draft,
      id: isEditingExistingCustom ? draft.id : `custom-${Date.now()}`,
      presetId: 'CUSTOM',
      isBuiltIn: false,
      name: isEditingExistingCustom ? draft.name : `${draft.name} (Custom)`,
      updatedAt: Date.now(),
    };

    const parsed = StrategyConfigSchema.safeParse(toSave);
    if (!parsed.success) {
      setStatusMessage(`Validation error: ${parsed.error.issues[0]?.message ?? 'Invalid config'}`);
      return;
    }

    await saveCustomStrategy(parsed.data);
    setDraft(parsed.data);
    setStatusMessage(`Saved strategy "${parsed.data.name}" to IndexedDB.`);
  };

  const handleDuplicateStrategy = async () => {
    const dup: StrategyConfig = {
      ...structuredClone(draft),
      id: `custom-${Date.now()}`,
      presetId: 'CUSTOM',
      isBuiltIn: false,
      name: `${draft.name} Copy`,
      updatedAt: Date.now(),
    };
    await saveCustomStrategy(dup);
    setDraft(dup);
    setStatusMessage(`Duplicated strategy as "${dup.name}".`);
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tostrade-strategy-${draft.name.toLowerCase().replace(/\s+/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const raw = JSON.parse(text) as unknown;
      const parsed = StrategyConfigSchema.safeParse(raw);
      if (!parsed.success) {
        setStatusMessage('Invalid strategy JSON schema.');
        return;
      }
      const imported: StrategyConfig = {
        ...parsed.data,
        id: `custom-${Date.now()}`,
        isBuiltIn: false,
        presetId: 'CUSTOM',
      };
      await saveCustomStrategy(imported);
      setDraft(imported);
      setStatusMessage(`Imported strategy "${imported.name}" successfully.`);
    } catch {
      setStatusMessage('Failed to parse strategy JSON file.');
    } finally {
      e.target.value = '';
    }
  };

  const addConditionRule = (side: 'BUY' | 'SELL') => {
    const newRule: StrategyConditionRule = {
      id: `rule-${side.toLowerCase()}-${Date.now()}`,
      label: `${side} Rule: RSI(14) Check`,
      metric: 'RSI_VALUE',
      operator: side === 'BUY' ? 'GT' : 'LT',
      threshold: 50,
      required: false,
      weight: 1,
    };
    if (side === 'BUY') {
      setDraft({ ...draft, buyConditions: [...draft.buyConditions, newRule] });
    } else {
      setDraft({ ...draft, sellConditions: [...draft.sellConditions, newRule] });
    }
  };

  const updateConditionRule = (
    side: 'BUY' | 'SELL',
    ruleId: string,
    partial: Partial<StrategyConditionRule>
  ) => {
    if (side === 'BUY') {
      setDraft({
        ...draft,
        buyConditions: draft.buyConditions.map((r) => (r.id === ruleId ? { ...r, ...partial } : r)),
      });
    } else {
      setDraft({
        ...draft,
        sellConditions: draft.sellConditions.map((r) =>
          r.id === ruleId ? { ...r, ...partial } : r
        ),
      });
    }
  };

  const removeConditionRule = (side: 'BUY' | 'SELL', ruleId: string) => {
    if (side === 'BUY' && draft.buyConditions.length > 1) {
      setDraft({
        ...draft,
        buyConditions: draft.buyConditions.filter((r) => r.id !== ruleId),
      });
    } else if (side === 'SELL' && draft.sellConditions.length > 1) {
      setDraft({
        ...draft,
        sellConditions: draft.sellConditions.filter((r) => r.id !== ruleId),
      });
    }
  };

  return (
    <div className="gv-strategy-grid">
      {/* Header & Preset Selector Grid */}
      <div className="gv-workflow-head p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="gv-workflow-title text-navy-900 dark:text-white flex items-center gap-2">
              <Sliders className="h-5 w-5 text-amber-500" />
              <span>Flexible Trading Strategy Builder &amp; Presets</span>
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Select one active deterministic strategy per analysis or customize conditions, risk parameters, and ATR multipliers.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap text-xs">
            <button
              type="button"
              onClick={() => void handleDuplicateStrategy()}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Copy className="h-3.5 w-3.5" />
              <span>Duplicate</span>
            </button>

            <button
              type="button"
              onClick={handleExportJson}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export JSON</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Import JSON</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json"
              onChange={(e) => void handleImportJson(e)}
              className="hidden"
            />

            <button
              type="button"
              onClick={() => setDraft(structuredClone(activeStrategy))}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset Changes</span>
            </button>
          </div>
        </div>

        {statusMessage && (
          <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200 flex items-center justify-between">
            <span>{statusMessage}</span>
            <button
              type="button"
              onClick={() => setStatusMessage(null)}
              className="text-xs font-bold underline"
            >
              Dismiss
            </button>
          </div>
        )}

      </div>
      <aside className="gv-strategy-library" aria-label="Strategy library">
        <h2>Strategy library</h2>
        <div className="grid gap-1">
          {allStrategies.map((s) => {
            const isSelected = s.id === selectedStrategyId;
            return (
              <div
                key={s.id}
                className={`p-2.5 rounded-md border transition flex flex-col justify-between ${
                  isSelected
                    ? 'bg-navy-900 text-white border-amber-500 shadow-sm'
                    : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-800 hover:border-amber-400'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <button type="button" aria-pressed={isSelected} onClick={() => setSelectedStrategyId(s.id)} className="text-left text-xs font-bold">{s.name}</button>
                    {isSelected && <CheckCircle2 className="h-4 w-4 text-amber-400 shrink-0" />}
                  </div>
                  <p
                    className={`text-[11px] mt-1 line-clamp-2 ${
                      isSelected ? 'text-slate-300' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {s.description}
                  </p>
                </div>

                <div className="flex items-center justify-between mt-2.5 pt-2 border-t border-slate-200/20 text-[10px] font-mono">
                  <span>
                    TF: {s.activeTimeframe} → {s.trendConfirmationTimeframe}
                  </span>
                  <div className="flex items-center gap-2">
                    <span>Min R:R 1:{s.minRiskReward}</span>
                    {!s.isBuiltIn && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void deleteCustomStrategy(s.id);
                        }}
                        className="text-red-400 hover:text-red-300"
                        title="Delete Custom Strategy"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </aside>

      {/* Strategy Configuration Form */}
      <form
        onSubmit={handleSaveAsCustom}
        className="gv-panel gv-strategy-editor p-4 sm:p-5 space-y-5 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-bold text-navy-900 dark:text-white">
            Strategy Parameters &amp; Deterministic Rules Editor
          </h2>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-navy-950 font-bold flex items-center gap-1.5 shadow-xs"
          >
            <Save className="h-4 w-4" />
            <span>{draft.isBuiltIn ? 'Save as Custom Strategy' : 'Save Strategy Changes'}</span>
          </button>
        </div>

        {/* Basic Info & Timeframes */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div className="md:col-span-2">
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Strategy Name
            </label>
            <input
              type="text"
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              required
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Active Timeframe
            </label>
            <select
              value={draft.activeTimeframe}
              onChange={(e) =>
                setDraft({ ...draft, activeTimeframe: e.target.value as Timeframe })
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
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
              Trend Confirmation Timeframe
            </label>
            <select
              value={draft.trendConfirmationTimeframe}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  trendConfirmationTimeframe: e.target.value as Timeframe,
                })
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
            >
              {TIMEFRAMES.map((tf) => (
                <option key={tf} value={tf}>
                  {tf}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-4">
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Strategy Description
            </label>
            <input
              type="text"
              value={draft.description}
              onChange={(e) => setDraft({ ...draft, description: e.target.value })}
              required
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
            />
          </div>
        </div>

        {/* Risk, Stop Loss, Take Profit, and Validity Settings */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Min Confirmations
            </label>
            <input
              type="number"
              min={1}
              max={10}
              value={draft.minimumConfirmations}
              onChange={(e) =>
                setDraft({ ...draft, minimumConfirmations: Number(e.target.value) })
              }
              className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Min Risk/Reward
            </label>
            <input
              type="number"
              step={0.1}
              min={1.0}
              max={10.0}
              value={draft.minRiskReward}
              onChange={(e) => setDraft({ ...draft, minRiskReward: Number(e.target.value) })}
              className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Stop-Loss Method
            </label>
            <select
              value={draft.stopLossMethod}
              onChange={(e) =>
                setDraft({ ...draft, stopLossMethod: e.target.value as StopLossMethod })
              }
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            >
              <option value="ATR_MULTIPLIER">ATR Multiplier</option>
              <option value="SWING_EXTREME">Swing High/Low</option>
              <option value="SUPPORT_RESISTANCE">S/R Structure</option>
              <option value="FIXED_DOLLARS">Fixed Dollars ($)</option>
            </select>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Take-Profit Method
            </label>
            <select
              value={draft.takeProfitMethod}
              onChange={(e) =>
                setDraft({ ...draft, takeProfitMethod: e.target.value as TakeProfitMethod })
              }
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            >
              <option value="RISK_REWARD_MULTIPLES">R:R Multiples</option>
              <option value="ATR_TARGETS">ATR Targets</option>
              <option value="STRUCTURE_ZONES">Structure Zones</option>
            </select>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              ATR SL Multiplier
            </label>
            <input
              type="number"
              step={0.1}
              min={0.5}
              max={6.0}
              value={draft.atrSlMultiplier}
              onChange={(e) => setDraft({ ...draft, atrSlMultiplier: Number(e.target.value) })}
              className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Signal Validity (min)
            </label>
            <input
              type="number"
              min={5}
              max={1440}
              value={draft.validityDurationMinutes}
              onChange={(e) =>
                setDraft({ ...draft, validityDurationMinutes: Number(e.target.value) })
              }
              className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
            />
          </div>
        </div>

        {/* BUY & SELL Deterministic Conditions Builder */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-3 border-t border-slate-200 dark:border-slate-800">
          {/* BUY Conditions */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-emerald-700 dark:text-emerald-400 uppercase tracking-wider">
                BUY Conditions ({draft.buyConditions.length})
              </h3>
              <button
                type="button"
                onClick={() => addConditionRule('BUY')}
                className="px-2.5 py-1 rounded bg-emerald-600 text-white font-semibold flex items-center gap-1 text-[11px]"
              >
                <Plus className="h-3 w-3" />
                <span>Add BUY Rule</span>
              </button>
            </div>
            {draft.buyConditions.map((rule) => (
              <div
                key={rule.id}
                className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <input
                    type="text"
                    value={rule.label}
                    onChange={(e) =>
                      updateConditionRule('BUY', rule.id, { label: e.target.value })
                    }
                    className="flex-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 font-semibold"
                  />
                  <button
                    type="button"
                    onClick={() => removeConditionRule('BUY', rule.id)}
                    className="text-slate-400 hover:text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <select
                    value={rule.metric}
                    onChange={(e) =>
                      updateConditionRule('BUY', rule.id, {
                        metric: e.target.value as ConditionMetric,
                      })
                    }
                    className="px-2 py-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                  >
                    {ConditionMetricSchema.options.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>

                  <select
                    value={rule.operator}
                    onChange={(e) =>
                      updateConditionRule('BUY', rule.id, {
                        operator: e.target.value as ConditionOperator,
                      })
                    }
                    className="px-2 py-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                  >
                    <option value="GT">&gt;</option>
                    <option value="GTE">&gt;=</option>
                    <option value="LT">&lt;</option>
                    <option value="LTE">&lt;=</option>
                    <option value="EQ">==</option>
                    <option value="BETWEEN">BETWEEN</option>
                  </select>

                  <input
                    type="number"
                    step="0.1"
                    value={rule.threshold}
                    onChange={(e) =>
                      updateConditionRule('BUY', rule.id, {
                        threshold: Number(e.target.value),
                      })
                    }
                    className="px-2 py-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 font-mono"
                  />
                </div>
              </div>
            ))}
          </div>

          {/* SELL Conditions */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-red-700 dark:text-red-400 uppercase tracking-wider">
                SELL Conditions ({draft.sellConditions.length})
              </h3>
              <button
                type="button"
                onClick={() => addConditionRule('SELL')}
                className="px-2.5 py-1 rounded bg-red-600 text-white font-semibold flex items-center gap-1 text-[11px]"
              >
                <Plus className="h-3 w-3" />
                <span>Add SELL Rule</span>
              </button>
            </div>
            {draft.sellConditions.map((rule) => (
              <div
                key={rule.id}
                className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <input
                    type="text"
                    value={rule.label}
                    onChange={(e) =>
                      updateConditionRule('SELL', rule.id, { label: e.target.value })
                    }
                    className="flex-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 font-semibold"
                  />
                  <button
                    type="button"
                    onClick={() => removeConditionRule('SELL', rule.id)}
                    className="text-slate-400 hover:text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <select
                    value={rule.metric}
                    onChange={(e) =>
                      updateConditionRule('SELL', rule.id, {
                        metric: e.target.value as ConditionMetric,
                      })
                    }
                    className="px-2 py-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                  >
                    {ConditionMetricSchema.options.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>

                  <select
                    value={rule.operator}
                    onChange={(e) =>
                      updateConditionRule('SELL', rule.id, {
                        operator: e.target.value as ConditionOperator,
                      })
                    }
                    className="px-2 py-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                  >
                    <option value="GT">&gt;</option>
                    <option value="GTE">&gt;=</option>
                    <option value="LT">&lt;</option>
                    <option value="LTE">&lt;=</option>
                    <option value="EQ">==</option>
                    <option value="BETWEEN">BETWEEN</option>
                  </select>

                  <input
                    type="number"
                    step="0.1"
                    value={rule.threshold}
                    onChange={(e) =>
                      updateConditionRule('SELL', rule.id, {
                        threshold: Number(e.target.value),
                      })
                    }
                    className="px-2 py-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 font-mono"
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </form>
    </div>
  );
}
