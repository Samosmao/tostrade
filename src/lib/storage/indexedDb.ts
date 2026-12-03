import { IDBPDatabase, openDB } from 'idb';
import { z } from 'zod';
import { StorageRepository } from '@/types/architecture';
import {
  ChartDrawing,
  ChartDrawingSchema,
  SavedChartLayout,
  SavedChartLayoutSchema,
} from '@/types/drawing';
import { IndicatorPreset, IndicatorPresetSchema } from '@/types/indicators';
import { HistoricalSignalRecord, HistoricalSignalRecordSchema } from '@/types/signal';
import { StrategyConfig, StrategyConfigSchema } from '@/types/strategy';

const DB_NAME = 'goldvision_ai_db';
const DB_VERSION = 2;

const STORE_NAMES = {
  DRAWINGS: 'drawings',
  LAYOUTS: 'layouts',
  STRATEGIES: 'custom_strategies',
  INDICATOR_PRESETS: 'indicator_presets',
  SIGNAL_HISTORY: 'signal_history',
  META: 'schema_meta',
} as const;

export const WorkspaceExportSchema = z.object({
  schemaVersion: z.number().int().min(1),
  exportedAt: z.string(),
  application: z.literal('GoldVision AI'),
  drawings: z.array(ChartDrawingSchema).default([]),
  layouts: z.array(SavedChartLayoutSchema).default([]),
  customStrategies: z.array(StrategyConfigSchema).default([]),
  indicatorPresets: z.array(IndicatorPresetSchema).default([]),
  signalHistory: z.array(HistoricalSignalRecordSchema).default([]),
});

export type WorkspaceExportPayload = z.infer<typeof WorkspaceExportSchema>;

/**
 * IndexedDB implementation of `StorageRepository` (Version 1).
 * Includes automatic schema migration (v1 -> v2), per-record Zod validation
 * for graceful recovery from corrupted entries, and full JSON export/import.
 */
export class IndexedDbStorageRepository implements StorageRepository {
  public readonly version = DB_VERSION;
  public readonly backendType = 'INDEXED_DB' as const;
  private dbPromise: Promise<IDBPDatabase> | null = null;
  private memoryFallback = {
    drawings: new Map<string, ChartDrawing>(),
    layouts: new Map<string, SavedChartLayout>(),
    strategies: new Map<string, StrategyConfig>(),
    indicatorPresets: new Map<string, IndicatorPreset>(),
    signalHistory: new Map<string, HistoricalSignalRecord>(),
  };

  private async getDb(): Promise<IDBPDatabase | null> {
    if (typeof indexedDB === 'undefined') {
      return null;
    }
    if (!this.dbPromise) {
      this.dbPromise = openDB(DB_NAME, DB_VERSION, {
        upgrade(db, oldVersion) {
          if (oldVersion < 1) {
            if (!db.objectStoreNames.contains(STORE_NAMES.DRAWINGS)) {
              db.createObjectStore(STORE_NAMES.DRAWINGS, { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains(STORE_NAMES.LAYOUTS)) {
              db.createObjectStore(STORE_NAMES.LAYOUTS, { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains(STORE_NAMES.STRATEGIES)) {
              db.createObjectStore(STORE_NAMES.STRATEGIES, { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains(STORE_NAMES.INDICATOR_PRESETS)) {
              db.createObjectStore(STORE_NAMES.INDICATOR_PRESETS, { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains(STORE_NAMES.SIGNAL_HISTORY)) {
              db.createObjectStore(STORE_NAMES.SIGNAL_HISTORY, { keyPath: 'id' });
            }
          }
          if (oldVersion < 2) {
            if (!db.objectStoreNames.contains(STORE_NAMES.META)) {
              db.createObjectStore(STORE_NAMES.META, { keyPath: 'key' });
            }
          }
        },
      }).catch(() => {
        // Graceful recovery if browser IndexedDB is blocked or corrupted
        this.dbPromise = null;
        return null as unknown as IDBPDatabase;
      });
    }
    return this.dbPromise;
  }

  async getDrawings(symbol = 'XAU/USD'): Promise<ChartDrawing[]> {
    const db = await this.getDb();
    const rawItems = db
      ? await db.getAll(STORE_NAMES.DRAWINGS).catch(() => [])
      : Array.from(this.memoryFallback.drawings.values());

    const valid: ChartDrawing[] = [];
    for (const item of rawItems) {
      const parsed = ChartDrawingSchema.safeParse(item);
      if (parsed.success && (!symbol || parsed.data.symbol === symbol)) {
        valid.push(parsed.data);
      } else if (db && item && typeof item === 'object' && 'id' in item) {
        // Automatically purge corrupted record so it doesn't poison future loads
        await db.delete(STORE_NAMES.DRAWINGS, String((item as { id: unknown }).id)).catch(() => {});
      }
    }
    return valid.sort((a, b) => a.createdAt - b.createdAt);
  }

  async saveDrawing(drawing: ChartDrawing): Promise<void> {
    const validated = ChartDrawingSchema.parse(drawing);
    this.memoryFallback.drawings.set(validated.id, validated);
    const db = await this.getDb();
    if (db) {
      await db.put(STORE_NAMES.DRAWINGS, validated);
    }
  }

  async saveAllDrawings(drawings: ChartDrawing[]): Promise<void> {
    const db = await this.getDb();
    this.memoryFallback.drawings.clear();
    if (db) {
      const tx = db.transaction(STORE_NAMES.DRAWINGS, 'readwrite');
      await tx.store.clear();
      for (const d of drawings) {
        const parsed = ChartDrawingSchema.safeParse(d);
        if (parsed.success) {
          this.memoryFallback.drawings.set(parsed.data.id, parsed.data);
          await tx.store.put(parsed.data);
        }
      }
      await tx.done;
    } else {
      for (const d of drawings) {
        const parsed = ChartDrawingSchema.safeParse(d);
        if (parsed.success) {
          this.memoryFallback.drawings.set(parsed.data.id, parsed.data);
        }
      }
    }
  }

  async deleteDrawing(id: string): Promise<void> {
    this.memoryFallback.drawings.delete(id);
    const db = await this.getDb();
    if (db) {
      await db.delete(STORE_NAMES.DRAWINGS, id);
    }
  }

  async clearDrawings(): Promise<void> {
    this.memoryFallback.drawings.clear();
    const db = await this.getDb();
    if (db) {
      await db.clear(STORE_NAMES.DRAWINGS);
    }
  }

  async getLayouts(): Promise<SavedChartLayout[]> {
    const db = await this.getDb();
    const rawItems = db
      ? await db.getAll(STORE_NAMES.LAYOUTS).catch(() => [])
      : Array.from(this.memoryFallback.layouts.values());

    const valid: SavedChartLayout[] = [];
    for (const item of rawItems) {
      const parsed = SavedChartLayoutSchema.safeParse(item);
      if (parsed.success) {
        valid.push(parsed.data);
      } else if (db && item && typeof item === 'object' && 'id' in item) {
        await db.delete(STORE_NAMES.LAYOUTS, String((item as { id: unknown }).id)).catch(() => {});
      }
    }
    return valid.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async saveLayout(layout: SavedChartLayout): Promise<void> {
    const validated = SavedChartLayoutSchema.parse(layout);
    this.memoryFallback.layouts.set(validated.id, validated);
    const db = await this.getDb();
    if (db) {
      await db.put(STORE_NAMES.LAYOUTS, validated);
    }
  }

  async deleteLayout(id: string): Promise<void> {
    this.memoryFallback.layouts.delete(id);
    const db = await this.getDb();
    if (db) {
      await db.delete(STORE_NAMES.LAYOUTS, id);
    }
  }

  async getCustomStrategies(): Promise<StrategyConfig[]> {
    const db = await this.getDb();
    const rawItems = db
      ? await db.getAll(STORE_NAMES.STRATEGIES).catch(() => [])
      : Array.from(this.memoryFallback.strategies.values());

    const valid: StrategyConfig[] = [];
    for (const item of rawItems) {
      const parsed = StrategyConfigSchema.safeParse(item);
      if (parsed.success) {
        valid.push(parsed.data);
      } else if (db && item && typeof item === 'object' && 'id' in item) {
        await db.delete(STORE_NAMES.STRATEGIES, String((item as { id: unknown }).id)).catch(() => {});
      }
    }
    return valid;
  }

  async saveCustomStrategy(strategy: StrategyConfig): Promise<void> {
    const validated = StrategyConfigSchema.parse({
      ...strategy,
      updatedAt: Date.now(),
    });
    this.memoryFallback.strategies.set(validated.id, validated);
    const db = await this.getDb();
    if (db) {
      await db.put(STORE_NAMES.STRATEGIES, validated);
    }
  }

  async deleteCustomStrategy(id: string): Promise<void> {
    this.memoryFallback.strategies.delete(id);
    const db = await this.getDb();
    if (db) {
      await db.delete(STORE_NAMES.STRATEGIES, id);
    }
  }

  async getIndicatorPresets(): Promise<IndicatorPreset[]> {
    const db = await this.getDb();
    const rawItems = db
      ? await db.getAll(STORE_NAMES.INDICATOR_PRESETS).catch(() => [])
      : Array.from(this.memoryFallback.indicatorPresets.values());

    const valid: IndicatorPreset[] = [];
    for (const item of rawItems) {
      const parsed = IndicatorPresetSchema.safeParse(item);
      if (parsed.success) {
        valid.push(parsed.data);
      }
    }
    return valid.sort((a, b) => b.createdAt - a.createdAt);
  }

  async saveIndicatorPreset(preset: IndicatorPreset): Promise<void> {
    const validated = IndicatorPresetSchema.parse(preset);
    this.memoryFallback.indicatorPresets.set(validated.id, validated);
    const db = await this.getDb();
    if (db) {
      await db.put(STORE_NAMES.INDICATOR_PRESETS, validated);
    }
  }

  async deleteIndicatorPreset(id: string): Promise<void> {
    this.memoryFallback.indicatorPresets.delete(id);
    const db = await this.getDb();
    if (db) {
      await db.delete(STORE_NAMES.INDICATOR_PRESETS, id);
    }
  }

  async getSignalHistory(): Promise<HistoricalSignalRecord[]> {
    const db = await this.getDb();
    const rawItems = db
      ? await db.getAll(STORE_NAMES.SIGNAL_HISTORY).catch(() => [])
      : Array.from(this.memoryFallback.signalHistory.values());

    const valid: HistoricalSignalRecord[] = [];
    for (const item of rawItems) {
      const parsed = HistoricalSignalRecordSchema.safeParse(item);
      if (parsed.success) {
        valid.push(parsed.data);
      } else if (db && item && typeof item === 'object' && 'id' in item) {
        await db.delete(STORE_NAMES.SIGNAL_HISTORY, String((item as { id: unknown }).id)).catch(() => {});
      }
    }
    return valid.sort((a, b) => b.createdTimestamp - a.createdTimestamp);
  }

  async saveSignalRecord(record: HistoricalSignalRecord): Promise<void> {
    const validated = HistoricalSignalRecordSchema.parse(record);
    this.memoryFallback.signalHistory.set(validated.id, validated);
    const db = await this.getDb();
    if (db) {
      await db.put(STORE_NAMES.SIGNAL_HISTORY, validated);
    }
  }

  async updateSignalRecord(record: HistoricalSignalRecord): Promise<void> {
    await this.saveSignalRecord(record);
  }

  async clearSignalHistory(): Promise<void> {
    this.memoryFallback.signalHistory.clear();
    const db = await this.getDb();
    if (db) {
      await db.clear(STORE_NAMES.SIGNAL_HISTORY);
    }
  }

  async exportWorkspaceJson(): Promise<string> {
    const [drawings, layouts, customStrategies, indicatorPresets, signalHistory] =
      await Promise.all([
        this.getDrawings(),
        this.getLayouts(),
        this.getCustomStrategies(),
        this.getIndicatorPresets(),
        this.getSignalHistory(),
      ]);

    const payload: WorkspaceExportPayload = {
      schemaVersion: DB_VERSION,
      exportedAt: new Date().toISOString(),
      application: 'GoldVision AI',
      drawings,
      layouts,
      customStrategies,
      indicatorPresets,
      signalHistory,
    };

    return JSON.stringify(payload, null, 2);
  }

  async importWorkspaceJson(
    jsonString: string
  ): Promise<{ importedCounts: Record<string, number> }> {
    const raw = JSON.parse(jsonString) as unknown;
    const parsed = WorkspaceExportSchema.parse(raw);

    for (const d of parsed.drawings) await this.saveDrawing(d);
    for (const l of parsed.layouts) await this.saveLayout(l);
    for (const s of parsed.customStrategies) await this.saveCustomStrategy(s);
    for (const p of parsed.indicatorPresets) await this.saveIndicatorPreset(p);
    for (const h of parsed.signalHistory) await this.saveSignalRecord(h);

    return {
      importedCounts: {
        drawings: parsed.drawings.length,
        layouts: parsed.layouts.length,
        customStrategies: parsed.customStrategies.length,
        indicatorPresets: parsed.indicatorPresets.length,
        signalHistory: parsed.signalHistory.length,
      },
    };
  }

  async resetAllStorage(): Promise<void> {
    await Promise.all([
      this.clearDrawings(),
      this.clearSignalHistory(),
    ]);
    this.memoryFallback.layouts.clear();
    this.memoryFallback.strategies.clear();
    this.memoryFallback.indicatorPresets.clear();
    const db = await this.getDb();
    if (db) {
      await db.clear(STORE_NAMES.LAYOUTS);
      await db.clear(STORE_NAMES.STRATEGIES);
      await db.clear(STORE_NAMES.INDICATOR_PRESETS);
    }
  }
}

export const storageRepository = new IndexedDbStorageRepository();
