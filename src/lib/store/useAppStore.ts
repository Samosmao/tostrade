import { create } from 'zustand';
import { AIAnalysisResult } from '@/types/ai';
import {
  ChartDrawing,
  DrawingToolType,
  MultiChartMode,
  SavedChartLayout,
  SingleChartPaneConfig,
} from '@/types/drawing';
import { IndicatorConfig, IndicatorId, IndicatorPreset } from '@/types/indicators';
import { ProviderId, Timeframe } from '@/types/market';
import { HistoricalSignalRecord, TechnicalSignal } from '@/types/signal';
import { StrategyConfig } from '@/types/strategy';
import { DEFAULT_INDICATOR_CONFIGS } from '../indicators/engine';
import { SupportedLanguage } from '../i18n/translations';
import { storageRepository } from '../storage/indexedDb';
import { BUILTIN_STRATEGY_PRESETS } from '../strategies/presets';
import { useBrokerOffset } from './useBrokerOffset';

export type NavSectionId =
  | 'overview'
  | 'chart'
  | 'signals'
  | 'news'
  | 'strategy'
  | 'ai'
  | 'insights'
  | 'backtest'
  | 'positions'
  | 'journal'
  | 'history'
  | 'settings';

export type ChartSeriesType = 'candlestick' | 'line' | 'area' | 'bars';

const UI_PREFS_STORAGE_KEY = 'goldvision_ui_prefs_v2';
/** Which market the terminal shows; restored on the next visit by the app shell. */
export const ACTIVE_SYMBOL_STORAGE_KEY = 'goldvision_symbol_v1';

interface LightweightUiPrefs {
  theme: 'light' | 'dark';
  language: SupportedLanguage;
  timezone: string;
  sidebarCollapsed: boolean;
  activeTimeframe: Timeframe;
  chartType: ChartSeriesType;
  multiChartMode: MultiChartMode;
  syncCrosshair: boolean;
  syncTimeScale: boolean;
  selectedStrategyId: string;
  preferredProvider?: ProviderId;
  allowDemoFallback: boolean;
}

const DEFAULT_PANES: SingleChartPaneConfig[] = [
  {
    paneId: 'pane-1',
    timeframe: 'M15',
    chartType: 'candlestick',
    showIndicators: true,
    showSignals: true,
    showDrawings: true,
    enabledIndicators: ['EMA_9', 'EMA_21', 'EMA_50', 'EMA_200', 'SUPPORT_RESISTANCE'],
  },
  {
    paneId: 'pane-2',
    timeframe: 'H1',
    chartType: 'candlestick',
    showIndicators: true,
    showSignals: true,
    showDrawings: true,
    enabledIndicators: ['EMA_21', 'EMA_50', 'EMA_200', 'SUPPORT_RESISTANCE'],
  },
  {
    paneId: 'pane-3',
    timeframe: 'M5',
    chartType: 'candlestick',
    showIndicators: true,
    showSignals: true,
    showDrawings: false,
    enabledIndicators: ['EMA_9', 'EMA_21', 'SUPERTREND'],
  },
  {
    paneId: 'pane-4',
    timeframe: 'H4',
    chartType: 'candlestick',
    showIndicators: true,
    showSignals: true,
    showDrawings: false,
    enabledIndicators: ['EMA_50', 'EMA_200', 'SUPPORT_RESISTANCE', 'BOS_CHOCH'],
  },
];

export interface AppState {
  activeSymbol: string;
  setActiveSymbol: (symbol: string) => void;
  // Navigation & UI Preferences
  activeSection: NavSectionId;
  theme: 'light' | 'dark';
  language: SupportedLanguage;
  timezone: string;
  sidebarCollapsed: boolean;
  mobileMenuOpen: boolean;

  // Chart & Workspace State
  activeTimeframe: Timeframe;
  chartType: ChartSeriesType;
  multiChartMode: MultiChartMode;
  syncCrosshair: boolean;
  syncTimeScale: boolean;
  panes: SingleChartPaneConfig[];
  crosshairSyncState: { time: number | null; price: number | null; sourcePaneId: string | null };

  // Indicators (Chart-Visible Configurations)
  indicatorConfigs: IndicatorConfig[];
  indicatorPresets: IndicatorPreset[];

  // Strategies
  selectedStrategyId: string;
  customStrategies: StrategyConfig[];

  // Signals & AI
  latestSignal: TechnicalSignal | null;
  showSignalOverlay: boolean;
  latestAiAnalysis: AIAnalysisResult | null;
  signalHistory: HistoricalSignalRecord[];

  // Drawings & Layouts
  activeDrawingTool: DrawingToolType;
  selectedDrawingId: string | null;
  drawings: ChartDrawing[];
  undoStack: ChartDrawing[][];
  redoStack: ChartDrawing[][];
  savedLayouts: SavedChartLayout[];

  // Market Provider Settings
  preferredProvider: ProviderId | undefined;
  allowDemoFallback: boolean;
  storageHydrated: boolean;

  // Actions
  setActiveSection: (section: NavSectionId) => void;
  setTheme: (theme: 'light' | 'dark') => void;
  setLanguage: (lang: SupportedLanguage) => void;
  setTimezone: (tz: string) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setMobileMenuOpen: (open: boolean) => void;

  setActiveTimeframe: (tf: Timeframe) => void;
  setChartType: (type: ChartSeriesType) => void;
  setMultiChartMode: (mode: MultiChartMode) => void;
  setSyncCrosshair: (sync: boolean) => void;
  setSyncTimeScale: (sync: boolean) => void;
  updatePaneConfig: (paneId: string, partial: Partial<SingleChartPaneConfig>) => void;
  setCrosshairSyncState: (state: {
    time: number | null;
    price: number | null;
    sourcePaneId: string | null;
  }) => void;

  toggleIndicator: (id: IndicatorId) => void;
  updateIndicatorConfig: (id: IndicatorId, partial: Partial<IndicatorConfig>) => void;
  resetDefaultIndicators: () => void;
  saveIndicatorPreset: (name: string) => Promise<void>;
  applyIndicatorPreset: (preset: IndicatorPreset) => void;
  deleteIndicatorPreset: (id: string) => Promise<void>;

  setSelectedStrategyId: (id: string) => void;
  getActiveStrategy: () => StrategyConfig;
  saveCustomStrategy: (strategy: StrategyConfig) => Promise<void>;
  deleteCustomStrategy: (id: string) => Promise<void>;

  setLatestSignal: (signal: TechnicalSignal | null, persistToHistory?: boolean) => Promise<void>;
  setShowSignalOverlay: (show: boolean) => void;
  setLatestAiAnalysis: (analysis: AIAnalysisResult | null) => void;
  deleteSignalHistoryRecord: (id: string) => Promise<void>;
  clearSignalHistory: () => Promise<void>;
  updateSignalHistoryOutcomes: (records: HistoricalSignalRecord[]) => Promise<void>;

  setActiveDrawingTool: (tool: DrawingToolType) => void;
  setSelectedDrawingId: (id: string | null) => void;
  addDrawing: (drawing: ChartDrawing) => Promise<void>;
  updateDrawing: (id: string, partial: Partial<ChartDrawing>) => Promise<void>;
  deleteDrawing: (id: string) => Promise<void>;
  undoDrawing: () => Promise<void>;
  redoDrawing: () => Promise<void>;
  clearAllDrawings: () => Promise<void>;

  saveCurrentLayout: (name: string) => Promise<SavedChartLayout>;
  loadSavedLayout: (layout: SavedChartLayout) => Promise<void>;
  renameSavedLayout: (id: string, newName: string) => Promise<void>;
  deleteSavedLayout: (id: string) => Promise<void>;

  setPreferredProvider: (provider: ProviderId | undefined) => void;
  setAllowDemoFallback: (allow: boolean) => void;
  hydrateFromStorage: () => Promise<void>;
  resetApplicationState: () => Promise<void>;
}

function saveLightweightUiPrefs(state: Partial<AppState>) {
  if (typeof window === 'undefined') return;
  try {
    const existingRaw = window.localStorage.getItem(UI_PREFS_STORAGE_KEY);
    const existing = existingRaw ? (JSON.parse(existingRaw) as Partial<LightweightUiPrefs>) : {};
    const merged: Partial<LightweightUiPrefs> = {
      ...existing,
      ...(state.theme !== undefined ? { theme: state.theme } : {}),
      ...(state.language !== undefined ? { language: state.language } : {}),
      ...(state.timezone !== undefined ? { timezone: state.timezone } : {}),
      ...(state.sidebarCollapsed !== undefined ? { sidebarCollapsed: state.sidebarCollapsed } : {}),
      ...(state.activeTimeframe !== undefined ? { activeTimeframe: state.activeTimeframe } : {}),
      ...(state.chartType !== undefined ? { chartType: state.chartType } : {}),
      ...(state.multiChartMode !== undefined ? { multiChartMode: state.multiChartMode } : {}),
      ...(state.syncCrosshair !== undefined ? { syncCrosshair: state.syncCrosshair } : {}),
      ...(state.syncTimeScale !== undefined ? { syncTimeScale: state.syncTimeScale } : {}),
      ...(state.selectedStrategyId !== undefined
        ? { selectedStrategyId: state.selectedStrategyId }
        : {}),
      ...(state.preferredProvider !== undefined
        ? { preferredProvider: state.preferredProvider }
        : {}),
      ...(state.allowDemoFallback !== undefined
        ? { allowDemoFallback: state.allowDemoFallback }
        : {}),
    };
    window.localStorage.setItem(UI_PREFS_STORAGE_KEY, JSON.stringify(merged));
  } catch {
    // Ignore storage quota errors
  }
}

export const useAppStore = create<AppState>((set, get) => ({
  activeSymbol: 'XAU/USD',
  setActiveSymbol: (symbol) => {
    if (symbol === get().activeSymbol) return;
    // The broker offset is per market; switch it in the same step so no frame mixes one market's prices with the other's offset.
    useBrokerOffset.getState().use(symbol);
    try { window.localStorage.setItem(ACTIVE_SYMBOL_STORAGE_KEY, symbol); } catch { /* storage unavailable */ }
    set({activeSymbol:symbol,latestSignal:null,latestAiAnalysis:null,selectedDrawingId:null,crosshairSyncState:{time:null,price:null,sourcePaneId:null}});
  },
  activeSection: 'overview',
  theme: 'dark',
  language: 'en',
  timezone: 'UTC',
  sidebarCollapsed: false,
  mobileMenuOpen: false,

  activeTimeframe: 'M15',
  chartType: 'candlestick',
  multiChartMode: 'SINGLE',
  syncCrosshair: true,
  syncTimeScale: false,
  panes: DEFAULT_PANES.map((p) => ({ ...p })),
  crosshairSyncState: { time: null, price: null, sourcePaneId: null },

  indicatorConfigs: DEFAULT_INDICATOR_CONFIGS.map((c) => ({ ...c, params: { ...c.params } })),
  indicatorPresets: [],

  selectedStrategyId: BUILTIN_STRATEGY_PRESETS[0]!.id,
  customStrategies: [],

  latestSignal: null,
  showSignalOverlay: true,
  latestAiAnalysis: null,
  signalHistory: [],

  activeDrawingTool: 'CROSSHAIR',
  selectedDrawingId: null,
  drawings: [],
  undoStack: [],
  redoStack: [],
  savedLayouts: [],

  preferredProvider: undefined,
  allowDemoFallback: true,
  storageHydrated: false,

  setActiveSection: (section) => set({ activeSection: section, mobileMenuOpen: false }),

  setTheme: (theme) => {
    set({ theme });
    saveLightweightUiPrefs({ theme });
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', theme === 'dark');
    }
  },

  setLanguage: (language) => {
    if (typeof document !== 'undefined') document.documentElement.lang = language;
    set({ language });
    saveLightweightUiPrefs({ language });
  },

  setTimezone: (timezone) => {
    set({ timezone });
    saveLightweightUiPrefs({ timezone });
  },

  setSidebarCollapsed: (sidebarCollapsed) => {
    set({ sidebarCollapsed });
    saveLightweightUiPrefs({ sidebarCollapsed });
  },

  setMobileMenuOpen: (mobileMenuOpen) => set({ mobileMenuOpen }),

  setActiveTimeframe: (activeTimeframe) => {
    const panes = get().panes.map((p, idx) =>
      idx === 0 ? { ...p, timeframe: activeTimeframe } : p
    );
    set({ activeTimeframe, panes });
    saveLightweightUiPrefs({ activeTimeframe });
  },

  setChartType: (chartType) => {
    const panes = get().panes.map((p, idx) => (idx === 0 ? { ...p, chartType } : p));
    set({ chartType, panes });
    saveLightweightUiPrefs({ chartType });
  },

  setMultiChartMode: (multiChartMode) => {
    set({ multiChartMode });
    saveLightweightUiPrefs({ multiChartMode });
  },

  setSyncCrosshair: (syncCrosshair) => {
    set({ syncCrosshair });
    saveLightweightUiPrefs({ syncCrosshair });
  },

  setSyncTimeScale: (syncTimeScale) => {
    set({ syncTimeScale });
    saveLightweightUiPrefs({ syncTimeScale });
  },

  updatePaneConfig: (paneId, partial) => {
    const panes = get().panes.map((p) => (p.paneId === paneId ? { ...p, ...partial } : p));
    const updates: Partial<AppState> = { panes };
    if (paneId === 'pane-1' && partial.timeframe) {
      updates.activeTimeframe = partial.timeframe;
    }
    set(updates);
  },

  setCrosshairSyncState: (crosshairSyncState) => set({ crosshairSyncState }),

  toggleIndicator: (id) => {
    const updated = get().indicatorConfigs.map((c) =>
      c.id === id ? { ...c, enabled: !c.enabled } : c
    );
    set({ indicatorConfigs: updated });
  },

  updateIndicatorConfig: (id, partial) => {
    const updated = get().indicatorConfigs.map((c) =>
      c.id === id ? { ...c, ...partial } : c
    );
    set({ indicatorConfigs: updated });
  },

  resetDefaultIndicators: () => {
    set({
      indicatorConfigs: DEFAULT_INDICATOR_CONFIGS.map((c) => ({
        ...c,
        params: { ...c.params },
      })),
    });
  },

  saveIndicatorPreset: async (name) => {
    const preset: IndicatorPreset = {
      id: `ind-preset-${Date.now()}`,
      name,
      createdAt: Date.now(),
      configs: get().indicatorConfigs,
    };
    await storageRepository.saveIndicatorPreset(preset);
    const all = await storageRepository.getIndicatorPresets();
    set({ indicatorPresets: all });
  },

  applyIndicatorPreset: (preset) => {
    set({
      indicatorConfigs: preset.configs.map((c) => ({ ...c, params: { ...c.params } })),
    });
  },

  deleteIndicatorPreset: async (id) => {
    await storageRepository.deleteIndicatorPreset(id);
    const all = await storageRepository.getIndicatorPresets();
    set({ indicatorPresets: all });
  },

  setSelectedStrategyId: (selectedStrategyId) => {
    set({ selectedStrategyId });
    saveLightweightUiPrefs({ selectedStrategyId });
  },

  getActiveStrategy: () => {
    const { selectedStrategyId, customStrategies } = get();
    const custom = customStrategies.find((s) => s.id === selectedStrategyId);
    if (custom) return custom;
    const builtIn = BUILTIN_STRATEGY_PRESETS.find((s) => s.id === selectedStrategyId);
    return builtIn ?? BUILTIN_STRATEGY_PRESETS[0]!;
  },

  saveCustomStrategy: async (strategy) => {
    await storageRepository.saveCustomStrategy(strategy);
    const all = await storageRepository.getCustomStrategies();
    set({ customStrategies: all, selectedStrategyId: strategy.id });
    saveLightweightUiPrefs({ selectedStrategyId: strategy.id });
  },

  deleteCustomStrategy: async (id) => {
    await storageRepository.deleteCustomStrategy(id);
    const all = await storageRepository.getCustomStrategies();
    const currentSelected = get().selectedStrategyId;
    const nextSelected =
      currentSelected === id ? BUILTIN_STRATEGY_PRESETS[0]!.id : currentSelected;
    set({ customStrategies: all, selectedStrategyId: nextSelected });
  },

  setLatestSignal: async (signal, persistToHistory = true) => {
    set({ latestSignal: signal, showSignalOverlay: true });
    if (signal && persistToHistory) {
      const record: HistoricalSignalRecord = {
        id: signal.id,
        symbol: signal.symbol,
        timeframe: signal.timeframe,
        strategyId: signal.strategyId,
        strategyName: signal.strategyName,
        provider: signal.provider,
        providerName: signal.providerName,
        isDemo: signal.isDemo,
        direction: signal.direction,
        entry: signal.entry,
        stopLoss: signal.stopLoss,
        tp1: signal.tp1,
        tp2: signal.tp2,
        tp3: signal.tp3,
        riskRewardTp2: signal.riskRewardTp2,
        confidenceCategory: signal.confidenceCategory,
        createdTimestamp: signal.createdTimestamp,
        dataTimestamp: signal.dataTimestamp,
        expirationTimestamp: signal.expirationTimestamp,
        outcomeStatus: signal.direction === 'NO_TRADE' ? 'NO_TRADE_LOG' : 'PENDING',
        reasonSummary: signal.reasonSummary,
        confirmationsCount: signal.confirmations.length,
        failedCount: signal.failedConditions.length,
        source: signal.source,
      };
      await storageRepository.saveSignalRecord(record);
      const history = await storageRepository.getSignalHistory();
      set({ signalHistory: history });
    }
  },

  setShowSignalOverlay: (showSignalOverlay) => set({ showSignalOverlay }),

  setLatestAiAnalysis: (latestAiAnalysis) => set({ latestAiAnalysis }),

  deleteSignalHistoryRecord: async (id) => {
    const remaining = get().signalHistory.filter((r) => r.id !== id);
    await storageRepository.clearSignalHistory();
    for (const r of remaining) {
      await storageRepository.saveSignalRecord(r);
    }
    set({ signalHistory: remaining });
  },

  clearSignalHistory: async () => {
    await storageRepository.clearSignalHistory();
    set({ signalHistory: [] });
  },

  updateSignalHistoryOutcomes: async (records) => {
    for (const r of records) {
      await storageRepository.updateSignalRecord(r);
    }
    const updated = await storageRepository.getSignalHistory();
    set({ signalHistory: updated });
  },

  setActiveDrawingTool: (activeDrawingTool) => set({ activeDrawingTool }),
  setSelectedDrawingId: (selectedDrawingId) => set({ selectedDrawingId }),

  addDrawing: async (drawing) => {
    const prev = get().drawings;
    const next = [...prev, drawing];
    set({
      drawings: next,
      selectedDrawingId: drawing.id,
      activeDrawingTool: 'CROSSHAIR',
      undoStack: [...get().undoStack.slice(-29), prev],
      redoStack: [],
    });
    await storageRepository.saveDrawing(drawing);
  },

  updateDrawing: async (id, partial) => {
    const prev = get().drawings;
    let updatedItem: ChartDrawing | null = null;
    const next = prev.map((d) => {
      if (d.id === id) {
        updatedItem = { ...d, ...partial, updatedAt: Date.now() };
        return updatedItem;
      }
      return d;
    });
    if (updatedItem) {
      set({
        drawings: next,
        undoStack: [...get().undoStack.slice(-29), prev],
        redoStack: [],
      });
      await storageRepository.saveDrawing(updatedItem);
    }
  },

  deleteDrawing: async (id) => {
    const prev = get().drawings;
    const next = prev.filter((d) => d.id !== id);
    set({
      drawings: next,
      selectedDrawingId: get().selectedDrawingId === id ? null : get().selectedDrawingId,
      undoStack: [...get().undoStack.slice(-29), prev],
      redoStack: [],
    });
    await storageRepository.deleteDrawing(id);
  },

  undoDrawing: async () => {
    const { undoStack, redoStack, drawings } = get();
    if (undoStack.length === 0) return;
    const previousState = undoStack[undoStack.length - 1]!;
    set({
      drawings: previousState,
      undoStack: undoStack.slice(0, -1),
      redoStack: [...redoStack, drawings],
      selectedDrawingId: null,
    });
    await storageRepository.saveAllDrawings(previousState);
  },

  redoDrawing: async () => {
    const { undoStack, redoStack, drawings } = get();
    if (redoStack.length === 0) return;
    const nextState = redoStack[redoStack.length - 1]!;
    set({
      drawings: nextState,
      undoStack: [...undoStack, drawings],
      redoStack: redoStack.slice(0, -1),
      selectedDrawingId: null,
    });
    await storageRepository.saveAllDrawings(nextState);
  },

  clearAllDrawings: async () => {
    const prev = get().drawings;
    set({
      drawings: [],
      selectedDrawingId: null,
      undoStack: [...get().undoStack.slice(-29), prev],
      redoStack: [],
    });
    await storageRepository.clearDrawings();
  },

  saveCurrentLayout: async (name) => {
    const now = Date.now();
    const layout: SavedChartLayout = {
      id: `layout-${now}`,
      name,
      mode: get().multiChartMode,
      syncCrosshair: get().syncCrosshair,
      syncTimeScale: get().syncTimeScale,
      panes: get().panes,
      drawings: get().drawings,
      createdAt: now,
      updatedAt: now,
    };
    await storageRepository.saveLayout(layout);
    const layouts = await storageRepository.getLayouts();
    set({ savedLayouts: layouts });
    return layout;
  },

  loadSavedLayout: async (layout) => {
    await storageRepository.saveAllDrawings(layout.drawings);
    const primaryTf = layout.panes[0]?.timeframe ?? get().activeTimeframe;
    set({
      multiChartMode: layout.mode,
      syncCrosshair: layout.syncCrosshair,
      syncTimeScale: layout.syncTimeScale,
      panes: layout.panes,
      drawings: layout.drawings,
      activeTimeframe: primaryTf,
    });
  },

  renameSavedLayout: async (id, newName) => {
    const target = get().savedLayouts.find((l) => l.id === id);
    if (!target) return;
    const updated: SavedChartLayout = {
      ...target,
      name: newName,
      updatedAt: Date.now(),
    };
    await storageRepository.saveLayout(updated);
    const layouts = await storageRepository.getLayouts();
    set({ savedLayouts: layouts });
  },

  deleteSavedLayout: async (id) => {
    await storageRepository.deleteLayout(id);
    const layouts = await storageRepository.getLayouts();
    set({ savedLayouts: layouts });
  },

  setPreferredProvider: (preferredProvider) => {
    set({ preferredProvider });
    saveLightweightUiPrefs({ preferredProvider });
  },

  setAllowDemoFallback: (allowDemoFallback) => {
    set({ allowDemoFallback });
    saveLightweightUiPrefs({ allowDemoFallback });
  },

  hydrateFromStorage: async () => {
    if (typeof window !== 'undefined') {
      try {
        const rawPrefs = window.localStorage.getItem(UI_PREFS_STORAGE_KEY);
        if (rawPrefs) {
          const prefs = JSON.parse(rawPrefs) as Partial<LightweightUiPrefs>;
          if (prefs.theme === 'dark' || prefs.theme === 'light') {
            document.documentElement.classList.toggle('dark', prefs.theme === 'dark');
            set({ theme: prefs.theme });
          }
          if (prefs.language === 'en' || prefs.language === 'km') {
            document.documentElement.lang = prefs.language;
            set({ language: prefs.language });
          }
          if (prefs.timezone) set({ timezone: prefs.timezone });
          if (typeof prefs.sidebarCollapsed === 'boolean') {
            set({ sidebarCollapsed: prefs.sidebarCollapsed });
          }
          if (prefs.activeTimeframe) set({ activeTimeframe: prefs.activeTimeframe });
          if (prefs.chartType) set({ chartType: prefs.chartType });
          if (prefs.multiChartMode) set({ multiChartMode: prefs.multiChartMode });
          if (typeof prefs.syncCrosshair === 'boolean') {
            set({ syncCrosshair: prefs.syncCrosshair });
          }
          if (typeof prefs.syncTimeScale === 'boolean') {
            set({ syncTimeScale: prefs.syncTimeScale });
          }
          if (prefs.selectedStrategyId) {
            set({ selectedStrategyId: prefs.selectedStrategyId });
          }
          if (typeof prefs.allowDemoFallback === 'boolean') {
            set({ allowDemoFallback: prefs.allowDemoFallback });
          }
        }
      } catch {
        // Recover gracefully from corrupted localStorage prefs
        window.localStorage.removeItem(UI_PREFS_STORAGE_KEY);
      }
    }

    const [drawings, layouts, customStrategies, indicatorPresets, signalHistory] =
      await Promise.all([
        storageRepository.getDrawings(),
        storageRepository.getLayouts(),
        storageRepository.getCustomStrategies(),
        storageRepository.getIndicatorPresets(),
        storageRepository.getSignalHistory(),
      ]);

    set({
      drawings,
      savedLayouts: layouts,
      customStrategies,
      indicatorPresets,
      signalHistory,
      storageHydrated: true,
    });
  },

  resetApplicationState: async () => {
    await storageRepository.resetAllStorage();
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(UI_PREFS_STORAGE_KEY);
      document.documentElement.classList.remove('dark');
      document.documentElement.lang = 'en';
    }
    set({
      theme: 'dark',
      language: 'en',
      timezone: 'UTC',
      activeTimeframe: 'M15',
      chartType: 'candlestick',
      multiChartMode: 'SINGLE',
      panes: DEFAULT_PANES.map((p) => ({ ...p })),
      indicatorConfigs: DEFAULT_INDICATOR_CONFIGS.map((c) => ({
        ...c,
        params: { ...c.params },
      })),
      indicatorPresets: [],
      selectedStrategyId: BUILTIN_STRATEGY_PRESETS[0]!.id,
      customStrategies: [],
      latestSignal: null,
      latestAiAnalysis: null,
      signalHistory: [],
      drawings: [],
      undoStack: [],
      redoStack: [],
      savedLayouts: [],
      preferredProvider: undefined,
      allowDemoFallback: true,
    });
  },
}));
