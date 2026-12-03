import { prisma } from '@/lib/db/prisma';
import { DESK_SYMBOL_IDS, type DeskSymbol } from '@/lib/market/symbols';
import { BUILTIN_STRATEGY_PRESETS } from '@/lib/strategies/presets';
import type { StrategyConfig } from '@/types/strategy';

/**
 * Which strategies the scanner runs on each market, and how many of them must point the same way
 * before the AI panel is asked. Chosen by the super admin; every market starts with all strategies
 * and the original rule of four in agreement.
 */

export const SCAN_STRATEGIES: StrategyConfig[] = (Object.values(BUILTIN_STRATEGY_PRESETS) as StrategyConfig[]).filter((s) => s.id !== 'preset-custom-default');
const ALL_IDS = SCAN_STRATEGIES.map((s) => s.id);
/** Backtest on all eight: fewer than four in agreement was close to a coin flip. */
export const DEFAULT_MIN_AGREE = 4;

/** When the scanner may look for signals: always, not in a sideways market, or only in a trend (ADX 14 on the signal timeframe). */
export type RegimeMode = 'ALL' | 'NOT_RANGING' | 'TRENDING_ONLY';
export const REGIME_MODES: RegimeMode[] = ['ALL', 'NOT_RANGING', 'TRENDING_ONLY'];
/** Replay of 58 days of M15 candles (Sep to Nov 2026): signals issued in a sideways market lost on gold and on bitcoin, so the desk skips them unless the admin chooses otherwise. */
export const DEFAULT_REGIME_MODE: RegimeMode = 'NOT_RANGING';
/**
 * Per market. Gold waits for a trend: split in two periods, gold signals outside a trend lost in the first and only
 * trend signals were positive in both. Bitcoin's skip-sideways rule was positive in both parts, so it stays.
 */
export const DEFAULT_REGIME: Record<DeskSymbol, RegimeMode> = { 'XAU/USD': 'TRENDING_ONLY', 'BTC/USD': 'NOT_RANGING' };
/**
 * Whether the next higher timeframe (H1 for M15) must agree. On 120 days of gold M15 every setup that stayed
 * profitable needed it; without it the same rules lost. The admin can still switch it per market.
 */
export const DEFAULT_HTF: Record<DeskSymbol, boolean> = { 'XAU/USD': false, 'BTC/USD': true };
export interface StrategySelection {
  ids: string[]; minAgree: number; regimeMode: RegimeMode; htfCheck: boolean;
  /** Stand-alone gold strategies (lib/signals/extra.ts): issued on their own rules, outside the vote and the AI panel. Off unless the admin switches them on. */
  smc: boolean; delta: boolean;
  /** AI exit: the panel watches open positions and one that is in profit is closed when the market turns. Off unless the admin switches it on. */
  aiExit: boolean;
}

/** A sensible agreement count for a hand-picked set: four when there are enough, otherwise more than half. */
export const suggestedMinAgree = (count: number) => Math.max(1, Math.min(DEFAULT_MIN_AGREE, Math.floor(count / 2) + 1, count));

export function normalizeSelection(raw: unknown, symbol?: DeskSymbol): StrategySelection {
  const r = (raw ?? {}) as { ids?: unknown; minAgree?: unknown; regimeMode?: unknown; htfCheck?: unknown; smc?: unknown; delta?: unknown; aiExit?: unknown };
  // Gold never waits for H1: the owner's standing rule (25 Nov 2026). A saved Yes is ignored, so it cannot come back by a stray tap.
  const htfCheck = symbol === 'XAU/USD' ? false : typeof r.htfCheck === 'boolean' ? r.htfCheck : symbol ? DEFAULT_HTF[symbol] : true;
  const regimeMode = REGIME_MODES.includes(r.regimeMode as RegimeMode) ? (r.regimeMode as RegimeMode) : symbol ? DEFAULT_REGIME[symbol] : DEFAULT_REGIME_MODE;
  const picked = Array.isArray(r.ids) ? ALL_IDS.filter((id) => (r.ids as unknown[]).includes(id)) : [];
  // A market with no strategy would never produce a signal and nobody would know why: fall back to all.
  const ids = picked.length ? picked : [...ALL_IDS];
  const wanted = Number(r.minAgree);
  const minAgree = Number.isInteger(wanted) && wanted >= 1 ? Math.min(wanted, ids.length) : picked.length ? suggestedMinAgree(ids.length) : Math.min(DEFAULT_MIN_AGREE, ids.length);
  return { ids, minAgree, regimeMode, htfCheck, smc: r.smc === true, delta: r.delta === true, aiExit: r.aiExit === true };
}

const TTL_MS = 10_000;
const root = globalThis as typeof globalThis & { goldvisionStrategySelection?: { value: Record<DeskSymbol, StrategySelection>; at: number } };

/**
 * The H1 switch is stored under `htf2` for the same reason (a value saved as `htf` predates the 120-day replay).
 * Stored under `regime2`. A value saved as `regimeMode` dates from before the per-market defaults were measured
 * and is left behind on purpose, so each market starts from its tested default until the admin picks again.
 */
const fromStore = (raw: unknown) => { const r = (raw ?? {}) as Record<string, unknown>; return { ids: r.ids, minAgree: r.minAgree, regimeMode: r.regime2, htfCheck: r.htf2, smc: r.smc, delta: r.delta, aiExit: r.aiExit }; };
const toStore = (value: Record<DeskSymbol, StrategySelection>) => JSON.stringify(Object.fromEntries(Object.entries(value).map(([k, v]) => [k, { ids: v.ids, minAgree: v.minAgree, regime2: v.regimeMode, htf2: v.htfCheck, smc: v.smc, delta: v.delta, aiExit: v.aiExit }])));

function parse(json: string | null | undefined): Record<DeskSymbol, StrategySelection> {
  let stored: Record<string, unknown> = {};
  try { stored = JSON.parse(json || '{}') as Record<string, unknown>; } catch { /* damaged setting: defaults */ }
  return Object.fromEntries(DESK_SYMBOL_IDS.map((symbol) => [symbol, normalizeSelection(fromStore(stored[symbol]), symbol)])) as Record<DeskSymbol, StrategySelection>;
}

export async function getStrategySelections(): Promise<Record<DeskSymbol, StrategySelection>> {
  const hit = root.goldvisionStrategySelection;
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  try {
    const row = await prisma.systemSetting.findUnique({ where: { id: 'default' }, select: { symbolStrategiesJson: true } });
    const value = parse(row?.symbolStrategiesJson);
    root.goldvisionStrategySelection = { value, at: Date.now() };
    return value;
  } catch {
    return hit?.value ?? parse(null);
  }
}

export async function setStrategySelection(symbol: DeskSymbol, selection: StrategySelection): Promise<Record<DeskSymbol, StrategySelection>> {
  const current = await getStrategySelections();
  const value = { ...current, [symbol]: normalizeSelection(selection, symbol) };
  const json = toStore(value);
  await prisma.systemSetting.upsert({ where: { id: 'default' }, update: { symbolStrategiesJson: json }, create: { id: 'default', symbolStrategiesJson: json } });
  root.goldvisionStrategySelection = { value, at: Date.now() };
  return value;
}
