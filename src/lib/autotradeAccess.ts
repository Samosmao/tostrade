/**
 * Who may auto trade, and within what limits. The super admin grants each member one of three levels;
 * nobody trades without one. A real-money account needs three separate yeses: the super admin's
 * "demo and real" grant, the member's own acceptance of the risk on the website, and the
 * "allow real account" switch inside the EA on the member's own terminal.
 */
export type AutoTradeAccess = 'NONE' | 'DEMO' | 'LIVE';
export const AUTO_TRADE_ACCESS: AutoTradeAccess[] = ['NONE', 'DEMO', 'LIVE'];
export const toAccess = (value: unknown): AutoTradeAccess => (value === 'LIVE' ? 'LIVE' : value === 'DEMO' ? 'DEMO' : 'NONE');

/** Limits the super admin sets per member. */
export const MAX_LOT_CEILING = 5;
export const DEFAULT_MAX_LOT = 0.05;
export const DEFAULT_DAILY_LOSS_PCT = 3;

export type Gate = { ok: true } | { ok: false; reason: string };

/** May this member open new trades on an account of this kind right now? */
export function mayTrade(access: AutoTradeAccess, accountMode: 'DEMO' | 'LIVE', riskAccepted: boolean): Gate {
  if (access === 'NONE') return { ok: false, reason: 'Auto trade is not enabled for your Tos Trade account. Ask the admin.' };
  if (accountMode === 'DEMO') return { ok: true };
  if (access !== 'LIVE') return { ok: false, reason: 'This is a REAL account. The admin has enabled demo accounts only for you.' };
  if (!riskAccepted) return { ok: false, reason: 'This is a REAL account. Accept the real-money notice in Tos Trade > Settings > Auto trade first.' };
  return { ok: true };
}

/** The trading day is the Cambodia calendar day (UTC+7). */
export function cambodiaDayKey(date: Date): string {
  return new Date(date.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
}

/** Loss since the first reading of the day, as a percentage of that reading. Negative when the account is up. */
export function dailyLossPct(dayStartEquity: number | null | undefined, equity: number): number {
  if (!dayStartEquity || dayStartEquity <= 0) return 0;
  return ((dayStartEquity - equity) / dayStartEquity) * 100;
}

export const dailyLossReached = (dayStartEquity: number | null | undefined, equity: number, limitPct: number) => limitPct > 0 && dailyLossPct(dayStartEquity, equity) >= limitPct;

/** The lot a member typed, held to the admin's cap. */
export const capLot = (lot: number, maxLot: number) => Math.round(Math.min(lot, Math.max(0, maxLot)) * 100) / 100;

const CENT_CURRENCIES = new Set(['USC', 'EUC', 'GBC', 'AUC', 'CAC', 'CHC', 'JPC', 'CENT']);

/** Detects Exness Standard Cent accounts (currency like USC or instrument suffix like XAUUSDc). */
export function isCentAccount(currency?: string | null, instrument?: string | null): boolean {
  const cur = (currency ?? '').trim().toUpperCase();
  if (CENT_CURRENCIES.has(cur) || cur.endsWith('CENT')) return true;
  const sym = (instrument ?? '').trim();
  return sym.length > 6 && sym.endsWith('c');
}

/** Scales the admin's Standard-lot cap by 100x on Cent accounts (1.00 Cent lot = 0.01 Standard lot = same real risk). */
export function effectiveMaxLot(baseMaxLot: number, isCent: boolean): number {
  const clean = Math.max(0, baseMaxLot);
  if (!isCent) return clean;
  return Math.min(100, Math.round(clean * 100 * 100) / 100);
}
