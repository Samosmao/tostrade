/**
 * Instruments the desk trades. Everything symbol-specific lives here so the feed, the scanner,
 * the UI and auto trade agree. No server imports: the browser uses this file too.
 */
export type DeskSymbol = 'XAU/USD' | 'BTC/USD';

export interface DeskSymbolInfo {
  id: DeskSymbol;
  /** Short code shown in the UI and in alerts. */
  code: string;
  name: string;
  /** Binance USDⓈ-M contract that supplies the price. */
  upstream: string;
  providerName: string;
  /** Crypto never closes; gold follows the spot calendar (weekend closed). */
  alwaysOpen: boolean;
  /** Default gap between the Binance contract and the owner's broker, and the largest gap a user may type. */
  defaultOffset: number;
  maxOffset: number;
  /** Targets and stop measured from entry: fixed price distance for gold, percent of price for bitcoin. */
  ladder: { unit: 'price' | 'percent'; tp: readonly [number, number, number]; stop: number };
  /** Matches the broker's own name for the instrument (XAUUSDm, GOLD, BTCUSDm, ...). */
  brokerPattern: RegExp;
  /** Widest broker spread, in price, at which auto trade still enters by default. */
  defaultMaxSpread: number;
  /** Pause new signals around high-impact US releases. Gold spikes through its stop in those minutes; bitcoin reacts far less. */
  newsFilter: boolean;
}

export const DESK_SYMBOLS: Record<DeskSymbol, DeskSymbolInfo> = {
  'XAU/USD': {
    id: 'XAU/USD', code: 'XAUUSD', name: 'Gold / US Dollar', upstream: 'XAUUSDT', providerName: 'Binance XAUUSDT (real-time)',
    alwaysOpen: false, defaultOffset: -6, maxOffset: 100,
    // TP1 15, TP2 22.5, TP3 37.5, stop 10: the owner's choice (25 Nov 2026), a target larger than the stop.
    ladder: { unit: 'price', tp: [15, 22.5, 37.5], stop: 10 },
    brokerPattern: /XAU|GOLD/i, defaultMaxSpread: 0.6, newsFilter: true,
  },
  'BTC/USD': {
    id: 'BTC/USD', code: 'BTCUSD', name: 'Bitcoin / US Dollar', upstream: 'BTCUSDT', providerName: 'Binance BTCUSDT (real-time)',
    alwaysOpen: true, defaultOffset: 0, maxOffset: 3000,
    // The owner's first gold ladder as a share of price (10 / 15 / 25 near 3,500 is about 0.3 / 0.45 / 0.75 %). Positive in both parts of the replay, so unchanged.
    ladder: { unit: 'percent', tp: [0.3, 0.45, 0.75], stop: 0.45 },
    brokerPattern: /BTC|XBT/i, defaultMaxSpread: 40, newsFilter: false,
  },
};

export const DESK_SYMBOL_IDS = Object.keys(DESK_SYMBOLS) as DeskSymbol[];
export const DEFAULT_SYMBOL: DeskSymbol = 'XAU/USD';

export function isDeskSymbol(value: unknown): value is DeskSymbol {
  return typeof value === 'string' && value in DESK_SYMBOLS;
}

/** Stored rows and old clients may carry no symbol; they are gold. */
export function toDeskSymbol(value: unknown): DeskSymbol {
  return isDeskSymbol(value) ? value : DEFAULT_SYMBOL;
}

export function symbolCode(value: unknown): string {
  return DESK_SYMBOLS[toDeskSymbol(value)].code;
}

/** Desk symbol for a broker instrument name, or null when the EA sits on a chart the desk does not trade. */
export function deskSymbolForBroker(brokerSymbol: string): DeskSymbol | null {
  return DESK_SYMBOL_IDS.find((id) => DESK_SYMBOLS[id].brokerPattern.test(brokerSymbol)) ?? null;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/** Stop and target distances, in price, for an entry on this symbol. */
export function ladderDistances(symbol: DeskSymbol, entry: number): { stop: number; tp: [number, number, number] } {
  const l = DESK_SYMBOLS[symbol].ladder;
  const d = (v: number) => (l.unit === 'percent' ? r2((entry * v) / 100) : v);
  return { stop: d(l.stop), tp: [d(l.tp[0]), d(l.tp[1]), d(l.tp[2])] };
}

export function ladderLevels(symbol: DeskSymbol, direction: 'BUY' | 'SELL', entry: number) {
  const sign = direction === 'BUY' ? 1 : -1;
  const d = ladderDistances(symbol, entry);
  return { stopLoss: r2(entry - sign * d.stop), tp1: r2(entry + sign * d.tp[0]), tp2: r2(entry + sign * d.tp[1]), tp3: r2(entry + sign * d.tp[2]) };
}
