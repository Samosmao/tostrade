import { OHLCVCandle, Timeframe } from './market';
import { CalculatedIndicators, IndicatorPreset } from './indicators';
import { StrategyConfig } from './strategy';
import { HistoricalSignalRecord, TechnicalSignal } from './signal';
import { ChartDrawing, SavedChartLayout } from './drawing';

/**
 * ============================================================================
 * GOLDVISION AI — VERSIONED SCALABILITY INTERFACES (SECTIONS 2 & 24)
 * ============================================================================
 * Version 1: Next.js + TypeScript, IndexedDB Repository, In-Memory TTL Cache
 * Version 2: PostgreSQL Persistence Repository, Multi-User Accounts
 * Version 3: Python FastAPI Quantitative Engine, Redis Distributed Cache
 * Version 4: Authorized Broker Connectivity (DISABLED IN VERSION 1)
 */

/**
 * Repository abstraction allowing browser IndexedDB storage (V1) to be
 * replaced or supplemented by PostgreSQL (V2) without frontend rewrites.
 */
export interface StorageRepository {
  readonly version: number;
  readonly backendType: 'INDEXED_DB' | 'POSTGRESQL_API';

  // Drawings
  getDrawings(symbol?: string): Promise<ChartDrawing[]>;
  saveDrawing(drawing: ChartDrawing): Promise<void>;
  saveAllDrawings(drawings: ChartDrawing[]): Promise<void>;
  deleteDrawing(id: string): Promise<void>;
  clearDrawings(): Promise<void>;

  // Chart Layouts
  getLayouts(): Promise<SavedChartLayout[]>;
  saveLayout(layout: SavedChartLayout): Promise<void>;
  deleteLayout(id: string): Promise<void>;

  // Custom Strategies
  getCustomStrategies(): Promise<StrategyConfig[]>;
  saveCustomStrategy(strategy: StrategyConfig): Promise<void>;
  deleteCustomStrategy(id: string): Promise<void>;

  // Indicator Presets
  getIndicatorPresets(): Promise<IndicatorPreset[]>;
  saveIndicatorPreset(preset: IndicatorPreset): Promise<void>;
  deleteIndicatorPreset(id: string): Promise<void>;

  // Signal History
  getSignalHistory(): Promise<HistoricalSignalRecord[]>;
  saveSignalRecord(record: HistoricalSignalRecord): Promise<void>;
  updateSignalRecord(record: HistoricalSignalRecord): Promise<void>;
  clearSignalHistory(): Promise<void>;

  // Full Workspace Export / Import
  exportWorkspaceJson(): Promise<string>;
  importWorkspaceJson(jsonString: string): Promise<{ importedCounts: Record<string, number> }>;
  resetAllStorage(): Promise<void>;
}

/**
 * Quantitative Engine contract so calculation & signal evaluation can seamlessly
 * delegate to a Python FastAPI service (`POST /v1/quant/evaluate`) in Version 3.
 */
export interface QuantitativeEngineService {
  readonly engineVersion: string;
  readonly executionMode: 'LOCAL_TYPESCRIPT_V1' | 'REMOTE_FASTAPI_V3';

  computeIndicators(candles: OHLCVCandle[], timeframe: Timeframe): Promise<CalculatedIndicators>;
  evaluateStrategy(params: {
    candles: OHLCVCandle[];
    htfCandles?: OHLCVCandle[];
    strategy: StrategyConfig;
    timeframe: Timeframe;
  }): Promise<TechnicalSignal>;
}

/**
 * Distributed Cache contract so in-memory server caching (V1) can swap to Redis (V3).
 */
export interface MarketCacheAdapter {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, ttlMs: number): Promise<void>;
  delete(key: string): Promise<void>;
  clear(): Promise<void>;
}

/**
 * Version 4 Broker Connectivity Contract.
 * CRITICAL SAFETY INVARIANT: In Version 1, `autoTradingEnabled` MUST ALWAYS be `false`
 * and `executeOrder` MUST throw a hard disabled error.
 */
export interface BrokerIntegrationStatus {
  brokerId: 'exness' | 'mt4_mt5' | 'ctrader';
  name: string;
  status: 'COMING_SOON';
  autoTradingEnabled: false;
  orderExecutionSupported: false;
  credentialCollectionEnabled: false;
  targetReleaseVersion: '4.0.0';
  description: string;
}

export const V1_BROKER_INTEGRATIONS: readonly BrokerIntegrationStatus[] = Object.freeze([
  {
    brokerId: 'exness',
    name: 'Exness Institutional / Retail API',
    status: 'COMING_SOON',
    autoTradingEnabled: false,
    orderExecutionSupported: false,
    credentialCollectionEnabled: false,
    targetReleaseVersion: '4.0.0',
    description:
      'Direct Exness account read-only telemetry and explicit risk-gated execution will arrive in Version 4. Disabled in Version 1.',
  },
  {
    brokerId: 'mt4_mt5',
    name: 'MetaTrader 4 / MetaTrader 5 Bridge',
    status: 'COMING_SOON',
    autoTradingEnabled: false,
    orderExecutionSupported: false,
    credentialCollectionEnabled: false,
    targetReleaseVersion: '4.0.0',
    description:
      'ZeroMQ / WebAPI bridge for MetaTrader-compatible terminals with independent risk guardrails. Disabled in Version 1.',
  },
  {
    brokerId: 'ctrader',
    name: 'Spotware cTrader Open API',
    status: 'COMING_SOON',
    autoTradingEnabled: false,
    orderExecutionSupported: false,
    credentialCollectionEnabled: false,
    targetReleaseVersion: '4.0.0',
    description:
      'OAuth2 FIX/OpenAPI connector for multi-broker XAU/USD liquidity venues. Disabled in Version 1.',
  },
]);

export function assertAutoTradingDisabled(): void {
  throw new Error(
    'SECURITY_GUARD: Automatic order execution and broker credential collection are strictly disabled in Tos Trade Version 1.'
  );
}
