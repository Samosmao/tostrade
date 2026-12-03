'use client';

import React, { useEffect, useRef, useState } from 'react';
import { X, RotateCcw, Save, Trash2, Check, Layers } from 'lucide-react';
import { IndicatorCategory } from '@/types/indicators';
import { useAppStore } from '@/lib/store/useAppStore';

interface IndicatorsModalProps {
  open: boolean;
  onClose: () => void;
}

const CATEGORIES: Array<{ id: IndicatorCategory | 'ALL'; label: string }> = [
  { id: 'ALL', label: 'All Indicators' },
  { id: 'TREND', label: 'Trend' },
  { id: 'MOMENTUM', label: 'Momentum' },
  { id: 'VOLATILITY', label: 'Volatility' },
  { id: 'STRUCTURE', label: 'Market Structure' },
  { id: 'ADDITIONAL', label: 'Additional' },
];

export function IndicatorsModal({ open, onClose }: IndicatorsModalProps) {
  const {
    indicatorConfigs,
    toggleIndicator,
    updateIndicatorConfig,
    resetDefaultIndicators,
    indicatorPresets,
    saveIndicatorPreset,
    applyIndicatorPreset,
    deleteIndicatorPreset,
  } = useAppStore();

  const [selectedCategory, setSelectedCategory] = useState<IndicatorCategory | 'ALL'>('ALL');
  const [presetName, setPresetName] = useState('');

  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;

    dialog.showModal();
    return () => dialog.close();
  }, [open]);

  const filtered =
    selectedCategory === 'ALL'
      ? indicatorConfigs
      : indicatorConfigs.filter((c) => c.category === selectedCategory);

  const handleSavePreset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!presetName.trim()) return;
    await saveIndicatorPreset(presetName.trim());
    setPresetName('');
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="indicator-manager-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      className="gv-indicators gv-panel w-[calc(100%-1.5rem)] max-w-3xl max-h-[90dvh] overflow-hidden text-slate-900 dark:text-slate-100"
    >
      <div className="flex max-h-[89dvh] flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-navy-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Layers className="h-5 w-5 text-amber-400" />
            <div>
              <h2 id="indicator-manager-title" className="text-base font-semibold tracking-tight">
                Technical Indicators &amp; Market Structure Manager
              </h2>
              <p className="text-[11px] text-slate-400">
                Chart visibility is decoupled from strategy evaluation — hiding an overlay never alters signal logic.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close indicator manager"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-navy-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Category Tabs + Presets Bar */}
        <div className="px-5 py-3 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 flex-wrap">
            {CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategory(cat.id)}
                aria-pressed={selectedCategory === cat.id}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition ${
                  selectedCategory === cat.id
                    ? 'bg-navy-900 text-amber-400'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={resetDefaultIndicators}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Restore Defaults</span>
          </button>
        </div>

        {/* Indicator List */}
        <div className="flex-1 overflow-y-auto p-5 space-y-2.5">
          {filtered.map((ind) => (
            <div
              key={ind.id}
              className={`p-3 rounded-lg border transition flex flex-wrap items-center justify-between gap-3 ${
                ind.enabled
                  ? 'bg-amber-50/40 dark:bg-slate-800/80 border-amber-300/80 dark:border-amber-700/60'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
              }`}
            >
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => toggleIndicator(ind.id)}
                  aria-label={ind.name}
                  aria-pressed={ind.enabled}
                  className={`h-5 w-5 rounded flex items-center justify-center border transition ${
                    ind.enabled
                      ? 'bg-amber-500 border-amber-600 text-navy-950'
                      : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800'
                  }`}
                >
                  {ind.enabled && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                </button>
                <div>
                  <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <span>{ind.name}</span>
                    <span className="px-1.5 py-0.2 text-[10px] rounded bg-slate-100 dark:bg-slate-800 text-slate-500 font-normal">
                      {ind.pane === 'MAIN_OVERLAY' ? 'Price Overlay' : 'Oscillator Sub-Pane'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Customization Controls: Parameters, Color, Line Width */}
              <div className="flex items-center gap-2.5 flex-wrap text-xs">
                {Object.entries(ind.params).map(([paramKey, paramVal]) => (
                  <label
                    key={paramKey}
                    className="flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-400"
                  >
                    <span className="capitalize">{paramKey}:</span>
                    <input
                      type="number"
                      value={paramVal}
                      min={1}
                      max={500}
                      step={paramKey.toLowerCase().includes('mult') || paramKey.toLowerCase().includes('std') ? 0.5 : 1}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (Number.isFinite(val) && val > 0) {
                          updateIndicatorConfig(ind.id, {
                            params: { ...ind.params, [paramKey]: val },
                          });
                        }
                      }}
                      className="w-14 px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-mono text-xs"
                    />
                  </label>
                ))}

                {/* Color Picker */}
                <input
                  type="color"
                  aria-label={`${ind.name} color`}
                  value={ind.color}
                  onChange={(e) => updateIndicatorConfig(ind.id, { color: e.target.value })}
                  className="h-6 w-7 rounded border border-slate-300 dark:border-slate-700 cursor-pointer bg-transparent"
                />

                <select
                  aria-label={`${ind.name} line style`}
                  value={ind.lineStyle ?? 'solid'}
                  onChange={e => updateIndicatorConfig(ind.id, { lineStyle: e.target.value as 'solid' | 'dashed' | 'dotted' })}
                  className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="solid">Solid</option>
                  <option value="dashed">Dashed</option>
                  <option value="dotted">Dotted</option>
                </select>

                {/* Line Width */}
                <select
                  aria-label={`${ind.name} line width`}
                  value={ind.lineWidth}
                  onChange={(e) =>
                    updateIndicatorConfig(ind.id, {
                      lineWidth: Number(e.target.value) as 1 | 2 | 3 | 4,
                    })
                  }
                  className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs"
                >
                  <option value={1}>1px</option>
                  <option value={2}>2px</option>
                  <option value={3}>3px</option>
                  <option value={4}>4px</option>
                </select>
              </div>
            </div>
          ))}
        </div>

        {/* Footer: Save / Apply Indicator Presets */}
        <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <form onSubmit={handleSavePreset} className="flex items-center gap-2">
            <input
              type="text"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder="Save current indicator preset..."
              className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
            />
            <button
              type="submit"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-navy-900 hover:bg-slate-800 text-amber-400 text-xs font-semibold"
            >
              <Save className="h-3.5 w-3.5" />
              <span>Save Preset</span>
            </button>
          </form>

          {indicatorPresets.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] text-slate-500">Saved Presets:</span>
              {indicatorPresets.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center gap-1 px-2 py-1 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => applyIndicatorPreset(p)}
                    className="font-medium text-slate-700 dark:text-slate-200 hover:text-amber-600"
                  >
                    {p.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteIndicatorPreset(p.id)}
                    aria-label={`Delete indicator preset ${p.name}`}
                    className="text-slate-400 hover:text-red-600"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}
