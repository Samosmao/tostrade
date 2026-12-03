'use client';

import React, { useRef, useState } from 'react';
import {
  MousePointer,
  TrendingUp,
  Minus,
  SeparatorVertical,
  MoveUpRight,
  Square,
  Layers,
  AlignJustify,
  Type,
  ArrowUpRight,
  Ruler,
  ArrowUpCircle,
  ArrowDownCircle,
  Undo2,
  Redo2,
  Trash2,
  Grid,
  Columns,
  Square as SingleSquare,
  Save,
  Download,
  Upload,
  Play,
  Sparkles,
  Link2,
} from 'lucide-react';
import { DrawingToolType, SavedChartLayoutSchema } from '@/types/drawing';
import { TechnicalSignal } from '@/types/signal';
import { ChartSeriesType, useAppStore } from '@/lib/store/useAppStore';
import { IndicatorsModal } from '../chart/IndicatorsModal';
import { XauusdChartPane } from '../chart/XauusdChartPane';
import { useMarketCandles } from '@/lib/hooks/useMarketData';
import { TechnicalContext } from './TechnicalContext';

const DRAWING_TOOLS: Array<{
  id: DrawingToolType;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'CROSSHAIR', label: 'Pointer / Crosshair (Esc)', icon: MousePointer },
  { id: 'TRENDLINE', label: 'Trendline (2 clicks)', icon: TrendingUp },
  { id: 'HORIZONTAL_LINE', label: 'Horizontal Price Level (1 click)', icon: Minus },
  { id: 'VERTICAL_LINE', label: 'Vertical Time Marker (1 click)', icon: SeparatorVertical },
  { id: 'RAY', label: 'Trend Ray (2 clicks)', icon: MoveUpRight },
  { id: 'RECTANGLE', label: 'Rectangle Box (2 clicks)', icon: Square },
  { id: 'SR_ZONE', label: 'Support / Resistance Zone (2 clicks)', icon: Layers },
  { id: 'FIBONACCI', label: 'Fibonacci Retracement (2 clicks)', icon: AlignJustify },
  { id: 'TEXT', label: 'Text Annotation (1 click)', icon: Type },
  { id: 'ARROW', label: 'Directional Arrow (2 clicks)', icon: ArrowUpRight },
  { id: 'PRICE_RANGE', label: 'Price Range Measurer (2 clicks)', icon: Ruler },
  { id: 'LONG_POSITION', label: 'Long Position R:R Tool (1 click)', icon: ArrowUpCircle },
  { id: 'SHORT_POSITION', label: 'Short Position R:R Tool (1 click)', icon: ArrowDownCircle },
];

export function ChartWorkspaceView() {
  const {
    activeTimeframe,
    setActiveTimeframe,
    chartType,
    setChartType,
    multiChartMode,
    setMultiChartMode,
    syncCrosshair,
    setSyncCrosshair,
    panes,
    updatePaneConfig,
    activeDrawingTool,
    setActiveDrawingTool,
    drawings,
    undoStack,
    redoStack,
    undoDrawing,
    redoDrawing,
    clearAllDrawings,
    savedLayouts,
    saveCurrentLayout,
    loadSavedLayout,
    renameSavedLayout,
    deleteSavedLayout,
    getActiveStrategy,
    preferredProvider,
    allowDemoFallback,
    latestSignal,
    setLatestSignal,
    setActiveSection,
  } = useAppStore();

  const [indicatorsOpen, setIndicatorsOpen] = useState(false);
  const [layoutsOpen, setLayoutsOpen] = useState(false);
  const [newLayoutName, setNewLayoutName] = useState('');
  const [layoutError, setLayoutError] = useState<string | null>(null);
  const [evaluating, setEvaluating] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const strategy = getActiveStrategy();
  const [showContext, setShowContext] = useState(false);
  const { data } = useMarketCandles({ timeframe: activeTimeframe, preferredProvider, allowDemoFallback });

  const handleRunSignalOnChart = async () => {
    setEvaluating(true);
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
      if (res.ok) {
        const body = (await res.json()) as { signal: TechnicalSignal };
        await setLatestSignal(body.signal, true);
      }
    } finally {
      setEvaluating(false);
    }
  };

  const handleSaveLayout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLayoutName.trim()) return;
    await saveCurrentLayout(newLayoutName.trim());
    setNewLayoutName('');
  };

  const handleExportCurrentLayoutJson = () => {
    const payload = {
      id: `layout-export-${Date.now()}`,
      name: `Tos Trade XAUUSD Layout (${multiChartMode})`,
      mode: multiChartMode,
      syncCrosshair,
      syncTimeScale: false,
      panes,
      drawings,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tostrade-chart-layout-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportLayoutJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setLayoutError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const raw = JSON.parse(text) as unknown;
      const parsed = SavedChartLayoutSchema.safeParse(raw);
      if (!parsed.success) {
        setLayoutError('Invalid layout JSON schema.');
        return;
      }
      await loadSavedLayout(parsed.data);
    } catch {
      setLayoutError('Failed to parse layout JSON file.');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <section aria-labelledby="chart-workspace-title" className="gv-workbench">
      <header className="gv-desk-title">
        <div><p>MARKETS / ANALYSIS</p><h1 id="chart-workspace-title">Chart Workspace</h1><span>{useAppStore.getState().activeSymbol} · {activeTimeframe} · {strategy.name}</span></div>
        <div className="gv-desk-actions"><button type="button" aria-pressed={showContext} onClick={() => setShowContext(!showContext)}>Context</button></div>
      </header>
      {/* Top Chart Workspace Controls Bar */}
      <div className="gv-command-strip px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        {/* Left: Series Type + Indicators Button + Multi-Chart Switcher */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* Chart Series Type */}
          <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700">
            {(
              [
                { id: 'candlestick', label: 'Candles' },
                { id: 'bars', label: 'OHLC Bars' },
                { id: 'line', label: 'Line' },
                { id: 'area', label: 'Area' },
              ] as Array<{ id: ChartSeriesType; label: string }>
            ).map((ct) => (
              <button
                key={ct.id}
                type="button"
                onClick={() => setChartType(ct.id)}
                className={`px-2.5 py-1 rounded-md font-semibold transition ${
                  chartType === ct.id
                    ? 'bg-navy-900 text-amber-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {ct.label}
              </button>
            ))}
          </div>

          {/* Indicators Manager Button */}
          <button
            type="button"
            onClick={() => setIndicatorsOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 font-semibold text-slate-700 dark:text-slate-200"
          >
            <Layers className="h-3.5 w-3.5 text-amber-600" />
            <span>Indicators &amp; Structure</span>
          </button>

          {/* Multi-Chart Layout Switcher (Section 6: 1 Chart, 2 Charts, 4 Charts) */}
          <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setMultiChartMode('SINGLE')}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold ${
                multiChartMode === 'SINGLE'
                  ? 'bg-navy-900 text-amber-400'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
              title="Single Chart View"
            >
              <SingleSquare className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">1 Chart</span>
            </button>
            <button
              type="button"
              onClick={() => setMultiChartMode('SPLIT_2')}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold ${
                multiChartMode === 'SPLIT_2'
                  ? 'bg-navy-900 text-amber-400'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
              title="Two Charts Split View"
            >
              <Columns className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">2 Charts</span>
            </button>
            <button
              type="button"
              onClick={() => setMultiChartMode('GRID_4')}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold ${
                multiChartMode === 'GRID_4'
                  ? 'bg-navy-900 text-amber-400'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
              title="Four Charts Grid (M5 / M15 / H1 / H4)"
            >
              <Grid className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">4 Charts</span>
            </button>
          </div>

          {/* Synchronized Crosshair Toggle */}
          {multiChartMode !== 'SINGLE' && (
            <button
              type="button"
              onClick={() => setSyncCrosshair(!syncCrosshair)}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg border font-semibold ${
                syncCrosshair
                  ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
              }`}
            >
              <Link2 className="h-3.5 w-3.5" />
              <span>Sync Crosshair</span>
            </button>
          )}
        </div>

        {/* Right: Layouts Manager + Signal Evaluation + AI Analysis */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setLayoutsOpen(!layoutsOpen)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold text-slate-700 dark:text-slate-200"
          >
            <Save className="h-3.5 w-3.5 text-amber-600" />
            <span>Layouts ({savedLayouts.length})</span>
          </button>

          <button
            type="button"
            onClick={() => void handleRunSignalOnChart()}
            disabled={evaluating}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-navy-900 hover:bg-slate-800 text-amber-400 font-semibold transition disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            <span>{evaluating ? 'Evaluating...' : 'Generate Signal'}</span>
            {!evaluating && <span className="hidden sm:inline">({strategy.name})</span>}
          </button>

          <button
            type="button"
            onClick={() => setActiveSection('ai')}
            className="gv-primary flex items-center gap-1.5 px-3 py-1.5 rounded-md font-semibold transition"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>AI Analysis</span>
          </button>
        </div>
      </div>

      {/* Collapsible Layout Management Panel */}
      {layoutsOpen && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-md space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <form onSubmit={handleSaveLayout} className="flex min-w-0 flex-wrap items-center gap-2">
              <input
                type="text"
                value={newLayoutName}
                onChange={(e) => setNewLayoutName(e.target.value)}
                placeholder="Layout name (e.g. London Session M15+H1)..."
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white w-full sm:w-64"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-navy-900 text-amber-400 font-semibold flex items-center gap-1"
              >
                <Save className="h-3.5 w-3.5" />
                <span>Save Layout</span>
              </button>
            </form>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExportCurrentLayoutJson}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 font-medium"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export Layout JSON</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 font-medium"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Import Layout JSON</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json"
                onChange={(e) => void handleImportLayoutJson(e)}
                className="hidden"
              />
            </div>
          </div>

          {layoutError && <div className="text-red-600 font-medium">{layoutError}</div>}

          {savedLayouts.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              {savedLayouts.map((layout) => (
                <div
                  key={layout.id}
                  className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 dark:text-white truncate">
                      {layout.name}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {layout.mode} • {layout.drawings.length} drawings
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => void loadSavedLayout(layout)}
                      className="px-2 py-1 rounded bg-amber-500 text-navy-950 font-bold text-[11px]"
                    >
                      Load
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const renamed = window.prompt('Rename Layout:', layout.name);
                        if (renamed && renamed.trim()) {
                          void renameSavedLayout(layout.id, renamed.trim());
                        }
                      }}
                      className="px-2 py-1 rounded border border-slate-300 dark:border-slate-600 text-[11px]"
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteSavedLayout(layout.id)}
                      className="p-1 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className={showContext ? 'gv-desk-grid' : 'gv-desk-grid gv-no-context'}>
      <div className="flex flex-col lg:flex-row gap-2 min-w-0">
        <div role="group" aria-label="Drawing tools" className="gv-tool-rack grid grid-cols-8 sm:grid-cols-12 lg:grid-cols-1 lg:self-start p-1.5 items-center gap-1 shrink-0">
          {DRAWING_TOOLS.map((tool) => {
            const Icon = tool.icon;
            const active = activeDrawingTool === tool.id;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => setActiveDrawingTool(tool.id)}
                title={tool.label}
                aria-label={tool.label}
                aria-pressed={active}
                className={`flex min-h-9 items-center justify-center p-2 rounded-lg transition shrink-0 ${
                  active
                    ? 'bg-navy-900 text-amber-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4" />
              </button>
            );
          })}

          <div aria-hidden="true" className="hidden lg:block h-px w-6 bg-slate-200 dark:bg-slate-800 my-1 mx-auto" />

          {/* Undo */}
          <button
            type="button"
            onClick={() => void undoDrawing()}
            disabled={undoStack.length === 0}
            title="Undo Drawing (Ctrl+Z)"
            aria-label="Undo Drawing"
            className="p-2 rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
          >
            <Undo2 className="h-4 w-4" />
          </button>

          {/* Redo */}
          <button
            type="button"
            onClick={() => void redoDrawing()}
            disabled={redoStack.length === 0}
            title="Redo Drawing (Ctrl+Y)"
            aria-label="Redo Drawing"
            className="p-2 rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
          >
            <Redo2 className="h-4 w-4" />
          </button>

          {/* Clear All Drawings */}
          <button
            type="button"
            onClick={() => void clearAllDrawings()}
            disabled={drawings.length === 0}
            title="Clear All Drawings"
            aria-label="Clear All Drawings"
            className="p-2 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/50 disabled:opacity-30"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>

        {/* Chart Area (Single, 2-Split, or 4-Grid) */}
        <div className="flex-1 min-w-0">
          {multiChartMode === 'SINGLE' && (
            <XauusdChartPane
              paneId="pane-1"
              timeframe={activeTimeframe}
              chartType={chartType}
              height={485}
              showDrawingLayer={true}
              onTimeframeChange={(tf) => setActiveTimeframe(tf)}
            />
          )}

          {multiChartMode === 'SPLIT_2' && (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
              {panes.slice(0, 2).map((pane) => (
                <XauusdChartPane
                  key={pane.paneId}
                  paneId={pane.paneId}
                  timeframe={pane.timeframe}
                  chartType={chartType}
                  height={500}
                  showDrawingLayer={true}
                  onTimeframeChange={(tf) => updatePaneConfig(pane.paneId, { timeframe: tf })}
                />
              ))}
            </div>
          )}

          {multiChartMode === 'GRID_4' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {panes.slice(0, 4).map((pane) => (
                <XauusdChartPane
                  key={pane.paneId}
                  paneId={pane.paneId}
                  timeframe={pane.timeframe}
                  chartType={chartType}
                  height={310}
                  compactHeader={true}
                  showDrawingLayer={true}
                  onTimeframeChange={(tf) => updatePaneConfig(pane.paneId, { timeframe: tf })}
                />
              ))}
            </div>
          )}
        </div>
      </div>

        {showContext && <TechnicalContext data={data} signal={latestSignal} strategy={strategy.name} />}
      </div>
      <IndicatorsModal open={indicatorsOpen} onClose={() => setIndicatorsOpen(false)} />
    </section>
  );
}
