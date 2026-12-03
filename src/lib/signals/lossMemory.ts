/**
 * Loss memory: the desk's own record on a market, sorted by the conditions a signal was issued in.
 *
 * The AI models are not retrained. What "learning" means here is that every new vote is asked with
 * this record in front of the model: how past signals like this one ended, and what the last losses
 * looked like. Conditions with a poor record also become a caution on the signal.
 */
export type Session = 'Asia' | 'London' | 'London-NY overlap' | 'New York' | 'Late';

export interface MemoryRow {
  direction: string;
  /** TP1 / TP2 are wins, SL is a loss. Anything else is ignored. */
  status: string;
  createdAt: Date;
  regime: string | null;
  quality: number;
  strategiesAgainst: number;
  cautionsJson: string;
  votesJson: string;
}

export interface MemoryBucket {
  /** e.g. "SELL", "London", "BUY in London-NY overlap", "Ranging". */
  label: string;
  wins: number;
  losses: number;
  winRate: number;
  /** True when the signal being judged now falls in this bucket. */
  appliesNow: boolean;
  /** Enough signals, and most of them lost. */
  weak: boolean;
}

export interface LossMemory {
  closed: number;
  wins: number;
  losses: number;
  winRate: number | null;
  buckets: MemoryBucket[];
  recentLosses: Array<{ when: string; direction: string; session: Session; regime: string | null; cautions: string[]; aiSaid: string }>;
}

export interface CurrentSetup { direction: 'BUY' | 'SELL'; session: Session; regime: string | null }

/** A bucket is reported from this many closed signals. */
export const MEMORY_MIN = 5;
/** A bucket counts as a weakness from this many signals with a win rate under MEMORY_WEAK_RATE. */
export const MEMORY_WEAK_MIN = 8;
export const MEMORY_WEAK_RATE = 45;

/** Trading session by UTC hour. */
export function sessionOf(date: Date): Session {
  const h = date.getUTCHours();
  if (h < 7) return 'Asia';
  if (h < 12) return 'London';
  if (h < 16) return 'London-NY overlap';
  if (h < 21) return 'New York';
  return 'Late';
}

const REGIME_LABEL: Record<string, string> = { TRENDING: 'Trending', RANGING: 'Ranging', MIXED: 'Mixed' };
const strings = (json: string): string[] => { try { const v = JSON.parse(json) as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; } catch { return []; } };

function firstReason(votesJson: string, direction: string): string {
  try {
    const votes = JSON.parse(votesJson) as Array<{ vote?: unknown; reason?: { en?: unknown } | null }>;
    const hit = Array.isArray(votes) ? votes.find((v) => v.vote === direction && typeof v.reason?.en === 'string') : undefined;
    return hit ? String(hit.reason!.en).replace(/\s+/g, ' ').slice(0, 140) : '';
  } catch { return ''; }
}

/** Rows newest first. `now` describes the signal being judged, so matching buckets can be marked. */
export function buildLossMemory(rows: readonly MemoryRow[], now?: CurrentSetup): LossMemory {
  const decided = rows.filter((r) => r.status === 'TP1' || r.status === 'TP2' || r.status === 'SL');
  const tally = new Map<string, { wins: number; losses: number; applies: boolean }>();
  const add = (label: string, won: boolean, applies: boolean) => {
    const t = tally.get(label) ?? { wins: 0, losses: 0, applies };
    if (won) t.wins++; else t.losses++;
    tally.set(label, t);
  };
  let wins = 0;
  for (const r of decided) {
    const won = r.status !== 'SL';
    if (won) wins++;
    const session = sessionOf(r.createdAt);
    const regime = r.regime ? REGIME_LABEL[r.regime] ?? null : null;
    const band = r.quality >= 90 ? 'AI confidence 90+' : r.quality >= 85 ? 'AI confidence 85-89' : r.quality >= 80 ? 'AI confidence 80-84' : r.quality >= 75 ? 'AI confidence 75-79' : null;
    add(r.direction, won, now?.direction === r.direction);
    add(session, won, now?.session === session);
    add(`${r.direction} in ${session}`, won, now?.direction === r.direction && now?.session === session);
    if (regime) {
      add(regime, won, now?.regime === r.regime);
      add(`${r.direction} while ${regime.toLowerCase()}`, won, now?.direction === r.direction && now?.regime === r.regime);
    }
    if (band) add(band, won, false);
    if (r.strategiesAgainst > 0) add('Some strategies pointed the other way', won, false);
  }
  const buckets: MemoryBucket[] = [...tally.entries()]
    .filter(([, t]) => t.wins + t.losses >= MEMORY_MIN)
    .map(([label, t]) => {
      const n = t.wins + t.losses, winRate = Math.round((t.wins / n) * 100);
      return { label, wins: t.wins, losses: t.losses, winRate, appliesNow: t.applies, weak: n >= MEMORY_WEAK_MIN && winRate < MEMORY_WEAK_RATE };
    })
    // What applies now first, then the weakest, so the part worth reading survives a short prompt.
    .sort((a, b) => Number(b.appliesNow) - Number(a.appliesNow) || a.winRate - b.winRate)
    .slice(0, 14);
  const recentLosses = decided.filter((r) => r.status === 'SL').slice(0, 4).map((r) => ({
    when: r.createdAt.toISOString().slice(0, 16).replace('T', ' ') + ' UTC', direction: r.direction, session: sessionOf(r.createdAt), regime: r.regime,
    cautions: strings(r.cautionsJson).slice(0, 3), aiSaid: firstReason(r.votesJson, r.direction),
  }));
  return { closed: decided.length, wins, losses: decided.length - wins, winRate: decided.length ? Math.round((wins / decided.length) * 100) : null, buckets, recentLosses };
}

/** Cautions for the signal being judged: the conditions it shares with a losing record. */
export function memoryCautions(memory: LossMemory): string[] {
  return memory.buckets.filter((b) => b.appliesNow && b.weak).slice(0, 2).map((b) => `${b.label} has won only ${b.winRate}% here (${b.wins} of ${b.wins + b.losses})`);
}
