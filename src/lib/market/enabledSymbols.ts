import { prisma } from '@/lib/db/prisma';
import { DESK_SYMBOL_IDS, isDeskSymbol, type DeskSymbol } from './symbols';

/**
 * Which markets the super admin has switched on. A market that is off is hidden from every member,
 * is not scanned for new signals and is not auto traded. Signals already running are still scored
 * to their result, so the record stays honest.
 */

const TTL_MS = 10_000; // the standby copy and the main copy each re-read at most this late
const root = globalThis as typeof globalThis & { goldvisionMarkets?: { value: DeskSymbol[]; at: number } };

const parse = (raw: string | null | undefined): DeskSymbol[] => {
  const list = (raw ?? '').split(',').filter(isDeskSymbol);
  // Never an empty desk: a damaged setting falls back to everything on.
  return list.length ? DESK_SYMBOL_IDS.filter((id) => list.includes(id)) : [...DESK_SYMBOL_IDS];
};

export async function getEnabledSymbols(): Promise<DeskSymbol[]> {
  const hit = root.goldvisionMarkets;
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  try {
    const row = await prisma.systemSetting.findUnique({ where: { id: 'default' }, select: { enabledSymbols: true } });
    const value = parse(row?.enabledSymbols);
    root.goldvisionMarkets = { value, at: Date.now() };
    return value;
  } catch {
    // Database hiccup: keep the last known answer rather than flipping markets on or off.
    return hit?.value ?? [...DESK_SYMBOL_IDS];
  }
}

export async function isSymbolEnabled(symbol: DeskSymbol): Promise<boolean> {
  return (await getEnabledSymbols()).includes(symbol);
}

export async function setEnabledSymbols(symbols: DeskSymbol[]): Promise<DeskSymbol[]> {
  const value = parse(symbols.join(','));
  await prisma.systemSetting.upsert({ where: { id: 'default' }, update: { enabledSymbols: value.join(',') }, create: { id: 'default', enabledSymbols: value.join(',') } });
  root.goldvisionMarkets = { value, at: Date.now() };
  return value;
}
