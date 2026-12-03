import { describe, it, vi } from 'vitest';
import { computeConfluence, defaultConfluence } from '@/lib/indicators/confluence';
import { BINANCE_PROVIDER_NAME } from '@/lib/market/binanceLive';
import { evaluateTechnicalSignal } from '@/lib/signals/generator';
import { sessionOf } from '@/lib/signals/lossMemory';
import { adx, atr, classifyRegime, suitsRegime } from '@/lib/signals/regime';
import { BUILTIN_STRATEGY_PRESETS } from '@/lib/strategies/presets';
import { TIMEFRAME_METADATA, type OHLCVCandle, type Timeframe } from '@/types/market';
import type { StrategyConfig } from '@/types/strategy';

/**
 * Replay of the signal desk's rule stage on real candles (no AI panel: that cannot be replayed).
 * RUN_NET=1 BT_TF=M5 npx vitest run -c vitest.net.config.ts src/tests/backtest.net.test.ts
 * Entry is the close of the signal candle; a stop and a target in the same candle counts as a loss.
 */
const INTERVAL: Record<string, string> = { M5: '5m', M15: '15m', M30: '30m', H1: '1h', H4: '4h', D1: '1d' };
const HIGHER: Record<string, Timeframe> = { M5: 'M15', M15: 'H1', H1: 'H4', H4: 'D1' };

async function klines(tf: Timeframe, limit: number): Promise<OHLCVCandle[]> {
  // Binance returns at most 1500 candles a call; page backwards with endTime for longer histories.
  const out: OHLCVCandle[] = [];
  let end: number | undefined;
  while (out.length < limit) {
    const res = await fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=${process.env.BT_SYMBOL ?? 'XAUUSDT'}&interval=${INTERVAL[tf]}&limit=${Math.min(1500, limit - out.length)}${end ? `&endTime=${end}` : ''}`);
    const rows = (await res.json()) as unknown[][];
    if (!Array.isArray(rows) || !rows.length) break;
    out.unshift(...rows.map((r) => ({ time: Math.floor(Number(r[0]) / 1000), open: Number(r[1]), high: Number(r[2]), low: Number(r[3]), close: Number(r[4]), volume: Number(r[5]), isConfirmed: true, takerBuy: Number(r[9]) })));
    end = Number(rows[0][0]) - 1;
    if (rows.length < 1500) break;
  }
  return out;
}

interface Cand { id: string; direction: 'BUY' | 'SELL'; entry: number; sl: number; tp1: number; score: number }
interface Step { i: number; buys: Cand[]; sells: Cand[]; higher?: string; higher2?: string; higher4?: string; higherSent?: number; adx: number | null; atr: number | null; t: number; adxPrev?: number | null; pdi?: number | null; mdi?: number | null; d1?: number; d3?: number; vr?: number }

/** +DI and -DI (Wilder, 14) on the last candle of a window, the same window the scanner reads. */
function directional(c: readonly OHLCVCandle[], n = 14): { pdi: number; mdi: number } | null {
  if (c.length < n + 2) return null;
  let tr = 0, p = 0, m = 0;
  for (let i = 1; i < c.length; i++) {
    const up = c[i].high - c[i - 1].high, dn = c[i - 1].low - c[i].low;
    const t = Math.max(c[i].high - c[i].low, Math.abs(c[i].high - c[i - 1].close), Math.abs(c[i].low - c[i - 1].close));
    const pp = up > dn && up > 0 ? up : 0, mm = dn > up && dn > 0 ? dn : 0;
    if (i <= n) { tr += t; p += pp; m += mm; } else { tr = tr - tr / n + t; p = p - p / n + pp; m = m - m / n + mm; }
  }
  return tr > 0 ? { pdi: (100 * p) / tr, mdi: (100 * m) / tr } : null;
}

describe.runIf(process.env.RUN_NET === '1')('signal desk backtest', () => {
  it('replays the rule stage', async () => {
    const tf = (process.env.BT_TF ?? 'M5') as Timeframe;
    const sec = TIMEFRAME_METADATA[tf].seconds;
    const BARS = Number(process.env.BT_BARS ?? 1250);
    const frames = new Map<Timeframe, OHLCVCandle[]>();
    for (const f of ['M5', 'M15', 'M30', 'H1', 'H4', 'D1'] as Timeframe[]) frames.set(f, await klines(f, f === 'D1' ? 400 : f === tf ? BARS + 300 : f === 'M5' || f === 'M30' ? 300 : Math.max(3000, Math.ceil((BARS * sec) / TIMEFRAME_METADATA[f].seconds) + 400)));
    const base = frames.get(tf)!;
    const strategies = (Object.values(BUILTIN_STRATEGY_PRESETS) as StrategyConfig[]).filter((s) => s.id !== 'preset-custom-default');
    const upTo = (f: Timeframe, t: number, n: number) => { const s = TIMEFRAME_METADATA[f].seconds; const all = frames.get(f)!; let hi = all.length; while (hi > 0 && all[hi - 1].time + s > t) hi--; return all.slice(Math.max(0, hi - n), hi); };
    const MAX_BARS = 48;
    const steps: Step[] = [];
    vi.useFakeTimers();
    const start = Math.max(260, base.length - BARS);
    for (let i = start; i < base.length - 2; i++) {
      const t = base[i].time + sec;
      vi.setSystemTime(new Date(t * 1000 + 1000));
      const candles = base.slice(i - 249, i + 1);
      const buys: Cand[] = [], sells: Cand[] = [];
      for (const strategy of strategies) {
        try {
          const s = evaluateTechnicalSignal({ symbol: 'XAU/USD', candles, htfCandles: upTo(strategy.trendConfirmationTimeframe, t, 220), strategy, timeframe: tf, provider: 'binance', providerName: BINANCE_PROVIDER_NAME, isDemo: false, isStale: false });
          if (s.direction === 'NO_TRADE' || s.entry == null || s.stopLoss == null || s.tp1 == null) continue;
          if (s.confidenceCategory === 'LOW_CONFLUENCE_WATCH' || s.confidenceCategory === 'NO_SETUP') continue;
          (s.direction === 'BUY' ? buys : sells).push({ id: strategy.id.replace('preset-', ''), direction: s.direction, entry: s.entry, sl: s.stopLoss, tp1: s.tp1, score: s.confidenceHeuristicScore });
        } catch { /* skip */ }
      }
      const act = (f?: Timeframe) => (f ? computeConfluence(upTo(f, t, 250), TIMEFRAME_METADATA[f].seconds, t).at(-1)?.action : undefined);
      const h = HIGHER[tf];
      const p4 = h ? computeConfluence(upTo(h, t, 250), TIMEFRAME_METADATA[h].seconds, t, { ...defaultConfluence, minimumRules: 4 }).at(-1) : undefined;
      const di = directional(candles);
      // Order flow from the venue itself: taker buys minus taker sells as a share of volume (1 candle and 3 candles),
      // and this candle's volume against the average of the 20 before it.
      const flowOf = (k: number) => { const c = base[k] as OHLCVCandle & { takerBuy?: number }; const v = c.volume ?? 0; return { v, b: c.takerBuy ?? v / 2 }; };
      const f1 = flowOf(i), f3 = [i, i - 1, i - 2].map(flowOf).reduce((a, x) => ({ v: a.v + x.v, b: a.b + x.b }), { v: 0, b: 0 });
      let v20 = 0; for (let k = i - 20; k < i; k++) v20 += (base[k].volume ?? 0) / 20;
      steps.push({ i, buys, sells, higher: act(h), higher2: act(h ? HIGHER[h] : undefined), higher4: p4?.action, higherSent: p4?.sentiment, adx: adx(candles), atr: atr(candles), t, adxPrev: adx(base.slice(i - 251, i - 1)), pdi: di?.pdi ?? null, mdi: di?.mdi ?? null, d1: f1.v ? (2 * f1.b - f1.v) / f1.v : 0, d3: f3.v ? (2 * f3.b - f3.v) / f3.v : 0, vr: v20 ? f1.v / v20 : 1 });
    }
    vi.useRealTimers();
    // BT_IDS: replay only the strategies the admin has switched on (ids without the preset- prefix, comma separated).
    if (process.env.BT_IDS) { const on = process.env.BT_IDS.split(','); for (const st of steps) { st.buys = st.buys.filter((c) => on.includes(c.id)); st.sells = st.sells.filter((c) => on.includes(c.id)); } }

    const outcome = (c: Cand, i: number): { r: number; kind: 'W' | 'L' | 'E'; bars: number } => {
      const risk = Math.abs(c.entry - c.sl), reward = Math.abs(c.tp1 - c.entry);
      for (let k = i + 1; k < Math.min(base.length, i + 1 + MAX_BARS); k++) {
        const b = base[k];
        if (c.direction === 'BUY' ? b.low <= c.sl : b.high >= c.sl) return { r: -1, kind: 'L', bars: k - i };
        if (c.direction === 'BUY' ? b.high >= c.tp1 : b.low <= c.tp1) return { r: reward / risk, kind: 'W', bars: k - i };
      }
      const last = base[Math.min(base.length - 1, i + MAX_BARS)].close;
      return { r: (c.direction === 'BUY' ? last - c.entry : c.entry - last) / risk, kind: 'E', bars: MAX_BARS };
    };
    const report = (name: string, pick: (s: Step) => Cand | null, gap = 3) => {
      let n = 0, w = 0, l = 0, e = 0, total = 0, last = -99, buy = 0;
      for (const s of steps) {
        if (s.i - last < gap) continue;
        const c = pick(s);
        if (!c) continue;
        last = s.i;
        const o = outcome(c, s.i);
        n++; total += o.r; if (c.direction === 'BUY') buy++;
        if (o.kind === 'W') w++; else if (o.kind === 'L') l++; else e++;
      }
      console.log(`${name.padEnd(46)} n=${String(n).padStart(3)} buy=${String(buy).padStart(3)} W=${String(w).padStart(3)} L=${String(l).padStart(3)} E=${String(e).padStart(2)} win=${w + l ? Math.round((w / (w + l)) * 100) : 0}%  totalR=${total.toFixed(1)}  avgR=${n ? (total / n).toFixed(2) : '0'}`);
    };
    const best = (side: Cand[]) => [...side].sort((a, b) => b.score - a.score || Math.abs(a.entry - a.sl) - Math.abs(b.entry - b.sl))[0];
    const majority = (min: number, align: 'notOpposite' | 'aligned' | 'aligned2' | 'none', lead = 1) => (s: Step): Cand | null => {
      if (s.buys.length === s.sells.length) return null;
      const side = s.buys.length > s.sells.length ? s.buys : s.sells;
      const other = side === s.buys ? s.sells : s.buys;
      if (side.length < min || side.length - other.length < lead) return null;
      const dir = side[0].direction;
      if (align === 'notOpposite' && s.higher && s.higher !== 'WAIT' && s.higher !== dir) return null;
      if ((align === 'aligned' || align === 'aligned2') && s.higher !== dir) return null;
      if (align === 'aligned2' && s.higher2 !== dir) return null;
      return best(side);
    };

    console.log(`\n=== ${tf}: ${steps.length} candles replayed (${new Date(base[start].time * 1000).toISOString().slice(0, 16)} to ${new Date(base.at(-1)!.time * 1000).toISOString().slice(0, 16)}), entry at close, max ${MAX_BARS} bars ===`);
    report('CURRENT: majority, higher TF not opposite', majority(1, 'notOpposite'));
    report('min 4 strategies', majority(4, 'notOpposite'));
    report('min 5 strategies', majority(5, 'notOpposite'));
    report('min 6 strategies', majority(6, 'notOpposite'));
    report('majority + higher TF aligned', majority(1, 'aligned'));
    report('min 4 + higher TF aligned', majority(4, 'aligned'));
    report('min 5 + higher TF aligned', majority(5, 'aligned'));
    report('min 4 + two higher TFs aligned', majority(4, 'aligned2'));
    report('min 5 + two higher TFs aligned', majority(5, 'aligned2'));
    report('min 5, lead 4 + higher aligned', majority(5, 'aligned', 4));
    // Fixed small targets on the live rule (min 4 + higher TF aligned). Dollars of gold price; spread 0.25 charged per trade.
    console.log('--- fixed target / stop in $ on the live rule, after 0.25 spread ---');
    const SPREAD = 0.25;
    const live = majority(4, 'aligned');
    for (const [tp, sl] of [[1.5, 0], [1.5, 1.5], [1.5, 3], [3, 0], [3, 3], [3, 6], [5, 0], [5, 5], [5, 10], [10, 0], [10, 10], [15, 0], [15, 15]] as Array<[number, number]>) {
      let n = 0, w = 0, l = 0, money = 0, last = -99;
      for (const s of steps) {
        if (s.i - last < 3) continue;
        const c0 = live(s);
        if (!c0) continue;
        last = s.i;
        const buy = c0.direction === 'BUY';
        const stopDist = sl > 0 ? sl : Math.abs(c0.entry - c0.sl);
        const c = { ...c0, sl: buy ? c0.entry - stopDist : c0.entry + stopDist, tp1: buy ? c0.entry + tp : c0.entry - tp };
        const o = outcome(c, s.i);
        n++;
        const pnl = o.kind === 'W' ? tp : o.kind === 'L' ? -stopDist : o.r * stopDist;
        money += pnl - SPREAD;
        if (o.kind === 'W') w++; else if (o.kind === 'L') l++;
      }
      console.log(`TP $${String(tp).padEnd(4)} SL ${sl ? '$' + String(sl).padEnd(4) : 'strategy'}  n=${String(n).padStart(3)} win=${w + l ? Math.round((w / (w + l)) * 100) : 0}%  net per trade at 0.01 lot = $${(money / Math.max(n, 1)).toFixed(2)}  total = $${money.toFixed(0)}`);
    }
    // Owner's ladder: targets every $5 from entry. Two legs of 0.01: one closes at +5, then the stop moves to entry and the other runs to +10.
    console.log('--- two legs (TP1 +5, TP2 +10, stop to entry after TP1), per 0.01+0.01 lot, after spread ---');
    const T1 = Number(process.env.BT_TP1 ?? 5), T2 = Number(process.env.BT_TP2 ?? 10);
    console.log(`TP1 +${T1}, TP2 +${T2}`);
    for (const sl of [10, 15, 20, 0]) {
      let n = 0, full = 0, half = 0, loss = 0, money = 0, last = -99;
      for (const s of steps) {
        if (s.i - last < 3) continue;
        const c0 = live(s);
        if (!c0) continue;
        last = s.i; n++;
        const buy = c0.direction === 'BUY';
        const stop = sl > 0 ? sl : Math.abs(c0.entry - c0.sl);
        const px = (d: number) => (buy ? c0.entry + d : c0.entry - d);
        let tp1 = false, pnl: number | null = null;
        for (let k = s.i + 1; k < Math.min(base.length, s.i + 1 + MAX_BARS); k++) {
          const b = base[k];
          const hit = (level: number, up: boolean) => (up ? b.high >= level : b.low <= level);
          if (!tp1) {
            if (hit(px(-stop), !buy)) { pnl = -2 * stop; loss++; break; }
            if (hit(px(T1), buy)) { tp1 = true; if (hit(px(T2), buy)) { pnl = T1 + T2; full++; break; } continue; }
          } else {
            if (hit(px(0), !buy)) { pnl = T1; half++; break; }
            if (hit(px(T2), buy)) { pnl = T1 + T2; full++; break; }
          }
        }
        if (pnl == null) { const lastPx = base[Math.min(base.length - 1, s.i + MAX_BARS)].close; const move = buy ? lastPx - c0.entry : c0.entry - lastPx; pnl = tp1 ? T1 + move : 2 * move; }
        money += pnl - 2 * SPREAD;
      }
      console.log(`SL ${sl ? '$' + String(sl).padEnd(4) : 'strategy'}  n=${String(n).padStart(3)}  TP2=${String(full).padStart(3)} TP1only=${String(half).padStart(3)} SL=${String(loss).padStart(3)}  win=${Math.round(((full + half) / Math.max(full + half + loss, 1)) * 100)}%  net per signal = $${(money / Math.max(n, 1)).toFixed(2)}  total = $${money.toFixed(0)}`);
    }
    // Same ladder (TP1/TP2 from env, stop 1.5 x TP1), comparing who decides the direction. Higher TF must agree in every row.
    console.log('--- ladder by picker: consensus vs one strategy alone (higher TF aligned), per 0.01+0.01 lot, after spread ---');
    const T1g = T1, SPREADg = SPREAD;
    type Levels = { T1: number; T2: number; stop: number };
    const ladderRun = (name: string, pick: (s: Step) => Cand | null, custom?: (s: Step) => Levels | null) => {
      const PCT = Number(process.env.BT_PCT ?? 0); // targets as % of entry (other symbols); cost 0.03% a leg
      let n = 0, full = 0, half = 0, loss = 0, money = 0, last = -99, buys = 0;
      const cutL = steps[Math.floor((steps.length * 2) / 3)]!.i;
      const part = [0, 1].map(() => ({ n: 0, w: 0, money: 0 }));
      for (const s of steps) {
        if (s.i - last < 3) continue;
        const c0 = pick(s);
        if (!c0) continue;
        last = s.i; n++;
        const buy = c0.direction === 'BUY'; if (buy) buys++;
        const own = custom?.(s) ?? null;
        if (custom && !own) { n--; continue; }
        const T1 = own ? own.T1 : PCT ? (c0.entry * PCT) / 100 : T1g, T2 = own ? own.T2 : T1 * 1.5, stop = own ? own.stop : T1 * 1.5, SPREAD = PCT ? c0.entry * 0.0003 : SPREADg;
        const unit = PCT ? 100 / c0.entry : 1; // report % of price when PCT is set
        const px = (d: number) => (buy ? c0.entry + d : c0.entry - d);
        let tp1 = false, pnl: number | null = null;
        for (let k = s.i + 1; k < Math.min(base.length, s.i + 1 + MAX_BARS); k++) {
          const bar = base[k];
          const hit = (level: number, up: boolean) => (up ? bar.high >= level : bar.low <= level);
          if (!tp1) {
            if (hit(px(-stop), !buy)) { pnl = -2 * stop; loss++; break; }
            if (hit(px(T1), buy)) { tp1 = true; if (hit(px(T2), buy)) { pnl = T1 + T2; full++; break; } continue; }
          } else {
            if (hit(px(0), !buy)) { pnl = T1; half++; break; }
            if (hit(px(T2), buy)) { pnl = T1 + T2; full++; break; }
          }
        }
        if (pnl == null) { const lastPx = base[Math.min(base.length - 1, s.i + MAX_BARS)].close; const move = buy ? lastPx - c0.entry : c0.entry - lastPx; pnl = tp1 ? T1 + move : 2 * move; }
        money += (pnl - 2 * SPREAD) * unit;
        const pp = part[s.i < cutL ? 0 : 1]!;
        pp.n++; pp.money += (pnl - 2 * SPREAD) * unit; if (pnl > 0) pp.w++;
      }
      console.log(`PICK ${name.padEnd(28)} n=${String(n).padStart(3)} buy=${String(buys).padStart(3)} TP2=${String(full).padStart(3)} TP1=${String(half).padStart(3)} SL=${String(loss).padStart(3)} win=${Math.round(((full + half) / Math.max(full + half + loss, 1)) * 100)}%  per signal=${(money / Math.max(n, 1)).toFixed(3)}  total=${money.toFixed(1)}  | IN n=${part[0]!.n} win=${part[0]!.n ? Math.round((part[0]!.w / part[0]!.n) * 100) : 0}% total=${part[0]!.money.toFixed(1)} | OUT n=${part[1]!.n} win=${part[1]!.n ? Math.round((part[1]!.w / part[1]!.n) * 100) : 0}% total=${part[1]!.money.toFixed(1)}`);
    };
    ladderRun('consensus (min 4 of 8)', majority(4, 'aligned'));
    ladderRun('consensus (min 5 of 8)', majority(5, 'aligned'));
    ladderRun('consensus (min 6 of 8)', majority(6, 'aligned'));
    // Regime from ADX(14) on this timeframe. 'filter' drops the strategies built for the other kind of market.
    const counts = { TRENDING: 0, RANGING: 0, MIXED: 0 };
    for (const st of steps) counts[classifyRegime(st.adx)]++;
    console.log(`--- regime: trending ${counts.TRENDING}, mixed ${counts.MIXED}, ranging ${counts.RANGING} candles ---`);
    const regimePick = (min: number, mode: 'filter' | 'trendOnly' | 'notRanging' | 'rangeOnly' | 'filterNotRanging') => (st: Step): Cand | null => {
      const regime = classifyRegime(st.adx);
      if (mode === 'trendOnly' && regime !== 'TRENDING') return null;
      if ((mode === 'notRanging' || mode === 'filterNotRanging') && regime === 'RANGING') return null;
      if (mode === 'rangeOnly' && regime !== 'RANGING') return null;
      const keep = (c: Cand) => (mode !== 'filter' && mode !== 'filterNotRanging') || suitsRegime('preset-' + c.id, regime);
      return majority(min, 'aligned')({ ...st, buys: st.buys.filter(keep), sells: st.sells.filter(keep) });
    };
    ladderRun('regime filter, min 4', regimePick(4, 'filter'));
    ladderRun('regime filter, min 3', regimePick(3, 'filter'));
    ladderRun('trending only, min 4', regimePick(4, 'trendOnly'));
    ladderRun('not ranging, min 4', regimePick(4, 'notRanging'));
    ladderRun('ranging only, min 4', regimePick(4, 'rangeOnly'));
    ladderRun('filter + not ranging, min 4', regimePick(4, 'filterNotRanging'));
    ladderRun('filter + not ranging, min 3', regimePick(3, 'filterNotRanging'));
    // Sessions (UTC hour of the signal) on the live rule: min 4, higher TF aligned, sideways skipped.
    console.log('--- by session, live rule (min 4, higher TF aligned, not ranging) ---');
    const liveNow = regimePick(4, 'notRanging');
    const inSession = (names: string[]) => (st: Step) => (names.includes(sessionOf(new Date(st.t * 1000))) ? liveNow(st) : null);
    for (const name of ['Asia', 'London', 'London-NY overlap', 'New York', 'Late']) ladderRun(`session ${name}`, inSession([name]));
    ladderRun('London + overlap + New York', inSession(['London', 'London-NY overlap', 'New York']));
    ladderRun('all but Asia', inSession(['London', 'London-NY overlap', 'New York', 'Late']));
    ladderRun('all but Late', inSession(['Asia', 'London', 'London-NY overlap', 'New York']));
    // Ladder sized by ATR(14) of the signal candle instead of fixed distances. Same two-leg bookkeeping.
    const atrs = steps.map((st) => st.atr).filter((v): v is number => v != null).sort((a, b) => a - b);
    console.log(`--- ATR ladder on the live rule; median ATR ${atrs.length ? atrs[Math.floor(atrs.length / 2)]!.toFixed(2) : '-'} (price units) ---`);
    ladderRun('fixed ladder (live)', liveNow);
    for (const [sl, t1, t2] of [[1.5, 1, 1.5], [1.5, 1.5, 3], [2, 1.5, 3], [2, 2, 3], [1.5, 0.75, 1.5], [3, 2, 3], [2.5, 1.5, 2.5], [1, 1, 2]] as Array<[number, number, number]>) {
      ladderRun(`ATR SL ${sl} TP ${t1}/${t2}`, liveNow, (st) => (st.atr ? { stop: st.atr * sl, T1: st.atr * t1, T2: st.atr * t2 } : null));
    }
    // The same rule on this timeframe with ladders of different size (TP1 / TP2 / stop in price), split in two periods.
    if (!process.env.BT_PCT) {
      console.log('--- ladders by size, two legs, split IN (first two thirds) | OUT (last third) ---');
      for (const [t1, t2, sl] of [[10, 15, 15], [7, 10.5, 10.5], [5, 7.5, 7.5], [5, 10, 10], [5, 5, 10], [5, 5, 7.5], [7, 7, 10.5], [10, 10, 15], [3, 3, 10]] as Array<[number, number, number]>) {
        ladderRun(`VERIFY ${t1}/${t2}/${sl} not ranging`, regimePick(4, 'notRanging'), () => ({ T1: t1, T2: t2, stop: sl }));
        ladderRun(`VERIFY ${t1}/${t2}/${sl} any regime`, majority(4, 'aligned'), () => ({ T1: t1, T2: t2, stop: sl }));
        ladderRun(`VERIFY ${t1}/${t2}/${sl} trend only`, regimePick(4, 'trendOnly'), () => ({ T1: t1, T2: t2, stop: sl }));
      }
    }
    // Owner's idea for auto trade: gold only, 0.01 lot, close at +$3, then look for the next entry.
    // One position at a time; the next signal is taken only after the last one closed. The first two thirds of the
    // period and the last third are reported apart: a rule has to hold in both.
    if (!process.env.BT_PCT) {
      const TP = Number(process.env.BT_SMALL_TP ?? 3);
      const cutI = steps[Math.floor((steps.length * 2) / 3)]!.i;
      const days = (base.at(-1)!.time - base[start].time) / 86_400;
      console.log(`--- target $${TP} at 0.01 lot, one position at a time, spread ${SPREAD}; ${days.toFixed(0)} days; IN = first two thirds, OUT = last third ---`);
      const small = (name: string, pick: (st: Step) => Cand | null, sl: number) => {
        const parts = [0, 1].map(() => ({ n: 0, w: 0, money: 0, bars: 0 }));
        let busyUntil = -1;
        for (const st of steps) {
          if (st.i <= busyUntil) continue;
          const c0 = pick(st);
          if (!c0) continue;
          const buy = c0.direction === 'BUY';
          const stop = sl > 0 ? sl : Math.abs(c0.entry - c0.sl);
          let pnl: number | null = null, k = st.i + 1;
          for (; k < Math.min(base.length, st.i + 1 + MAX_BARS); k++) {
            const b = base[k];
            if (buy ? b.low <= c0.entry - stop : b.high >= c0.entry + stop) { pnl = -stop; break; }
            if (buy ? b.high >= c0.entry + TP : b.low <= c0.entry - TP) { pnl = TP; break; }
          }
          if (pnl == null) { k = Math.min(base.length - 1, st.i + MAX_BARS); pnl = buy ? base[k].close - c0.entry : c0.entry - base[k].close; }
          busyUntil = k;
          const part = parts[st.i < cutI ? 0 : 1]!;
          part.n++; part.money += pnl - SPREAD; part.bars += k - st.i; if (pnl > 0) part.w++;
        }
        const show = (x: (typeof parts)[number]) => `n=${String(x.n).padStart(3)} win=${String(x.n ? Math.round((x.w / x.n) * 100) : 0).padStart(3)}% net=$${x.money.toFixed(0).padStart(5)} each=$${(x.money / Math.max(x.n, 1)).toFixed(2).padStart(6)} held=${((x.bars / Math.max(x.n, 1)) * sec / 60).toFixed(0).padStart(3)}min`;
        const all = parts[0]!.n + parts[1]!.n;
        console.log(`SMALL ${name.padEnd(26)} SL ${sl ? '$' + String(sl).padEnd(4) : 'own  '} per day=${(all / days).toFixed(1).padStart(4)}  IN ${show(parts[0]!)}  OUT ${show(parts[1]!)}`);
      };
      const pickers: Array<[string, (st: Step) => Cand | null]> = [
        ['live rule (4, not ranging)', regimePick(4, 'notRanging')],
        ['4, trending only', regimePick(4, 'trendOnly')],
        ['3, not ranging', regimePick(3, 'notRanging')],
        ['2, not ranging', regimePick(2, 'notRanging')],
        ['5, trending only', regimePick(5, 'trendOnly')],
      ];
      for (const [name, pick] of pickers) for (const sl of [3, 4.5, 6, 9, 12, 15]) small(name, pick, sl);
    }
    // Owner's question (24 Nov 2026): search every setting for the most profitable setup, honestly.
    // Walk-forward: settings are ranked on the first two thirds (TRAIN) only, then judged on the last third (TEST),
    // which the ranking never saw. One 0.01 position at a time, spread charged, closed at market after MAX_BARS.
    if (process.env.BT_OPT && !process.env.BT_PCT) {
      const t0 = base[start].time, t1 = base.at(-1)!.time, daysAll = (t1 - t0) / 86_400;
      const third = (t: number) => Math.min(2, Math.floor(((t - t0) / (t1 - t0)) * 3));
      const COST = Number(process.env.BT_SPREAD ?? 0.3);
      const run = (pick: (st: Step) => Cand | null, tp: number, sl: number, log?: Array<{ t: number; end: number; net: number }>) => {
        const money = [0, 0, 0], n = [0, 0, 0];
        let w = 0, busy = -1, eq = 0, peak = 0, dd = 0, lossRun = 0, worst = 0;
        for (const st of steps) {
          if (st.i <= busy) continue;
          const c0 = pick(st);
          if (!c0) continue;
          const buy = c0.direction === 'BUY';
          let pnl: number | null = null, k = st.i + 1;
          for (; k < Math.min(base.length, st.i + 1 + MAX_BARS); k++) {
            const bar = base[k];
            if (buy ? bar.low <= c0.entry - sl : bar.high >= c0.entry + sl) { pnl = -sl; break; }
            if (buy ? bar.high >= c0.entry + tp : bar.low <= c0.entry - tp) { pnl = tp; break; }
          }
          if (pnl == null) { k = Math.min(base.length - 1, st.i + MAX_BARS); pnl = buy ? base[k].close - c0.entry : c0.entry - base[k].close; }
          busy = k;
          const net = pnl - COST, part = third(st.t);
          money[part] += net; n[part]++;
          log?.push({ t: st.t, end: base[k].time + sec, net });
          if (net > 0) { w++; lossRun = 0; } else { lossRun++; worst = Math.max(worst, lossRun); }
          eq += net; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq);
        }
        return { money, n, w, dd, worst };
      };
      // Owner's question (25 Nov 2026): does order flow (taker delta on the gold perpetual) help, as a filter or as an earlier trigger than ADX?
      if (process.env.BT_FLOW) {
        const MIN = Number(process.env.BT_MIN ?? 4);
        const sign = (d: 'BUY' | 'SELL') => (d === 'BUY' ? 1 : -1);
        const a = (st: Step) => st.adx ?? 0;
        const rise = (st: Step) => (st.adx != null && st.adxPrev != null ? st.adx - st.adxPrev : 0);
        type Gate = (st: Step, dir: 'BUY' | 'SELL') => boolean;
        const gates: Array<[string, Gate]> = [
          ['ADX>=25 (live)', (st) => a(st) >= 25],
          ['ADX>=25 + flow agrees (d3>0)', (st, d) => a(st) >= 25 && (st.d3 ?? 0) * sign(d) > 0],
          ['ADX>=25 + flow d3>0.05', (st, d) => a(st) >= 25 && (st.d3 ?? 0) * sign(d) > 0.05],
          ['ADX>=25 + flow d3>0.10', (st, d) => a(st) >= 25 && (st.d3 ?? 0) * sign(d) > 0.1],
          ['ADX>=25 + flow AGAINST (fade)', (st, d) => a(st) >= 25 && (st.d3 ?? 0) * sign(d) < 0],
          ['ADX>=20 + flow d3>0.05', (st, d) => a(st) >= 20 && (st.d3 ?? 0) * sign(d) > 0.05],
          ['any ADX + flow d3>0.05', (st, d) => (st.d3 ?? 0) * sign(d) > 0.05],
          ['any ADX + flow d3>0.10 + vol x1.5', (st, d) => (st.d3 ?? 0) * sign(d) > 0.1 && (st.vr ?? 1) >= 1.5],
          ['any ADX + vol x2 + flow d1>0.05', (st, d) => (st.vr ?? 1) >= 2 && (st.d1 ?? 0) * sign(d) > 0.05],
          ['ADX>=25 or (>=20, rising 3)', (st) => a(st) >= 25 || (a(st) >= 20 && rise(st) >= 3)],
          ['ADX>=25 or (>=20, rising 3, flow)', (st, d) => a(st) >= 25 || (a(st) >= 20 && rise(st) >= 3 && (st.d3 ?? 0) * sign(d) > 0.05)],
          ['ADX>=25 or (>=18, rising 4, vol x1.5)', (st) => a(st) >= 25 || (a(st) >= 18 && rise(st) >= 4 && (st.vr ?? 1) >= 1.5)],
          ['ADX>=25 or (vol x2 + flow d1>0.05)', (st, d) => a(st) >= 25 || ((st.vr ?? 1) >= 2 && (st.d1 ?? 0) * sign(d) > 0.05)],
        ];
        console.log(`--- FLOW: ${daysAll.toFixed(0)} days, min ${MIN} strategies, cost ${COST}; thirds are dollars at 0.01 lot ---`);
        for (const align of ['none', 'aligned'] as const) for (const [tp, sl] of [[12, 7], [7, 10.5]] as Array<[number, number]>) {
          console.log(`--- H1 ${align}, TP ${tp} / SL ${sl} ---`);
          for (const [name, gate] of gates) {
            const r = run((st) => { const c = majority(MIN, align)(st); return c && gate(st, c.direction) ? c : null; }, tp, sl);
            const n = r.n[0] + r.n[1] + r.n[2], money = r.money[0] + r.money[1] + r.money[2];
            console.log(`${name.padEnd(38)} n/day ${(n / daysAll).toFixed(1).padStart(4)} win ${String(n ? Math.round((r.w / n) * 100) : 0).padStart(2)}% $/day ${(money / daysAll).toFixed(2).padStart(6)} | thirds ${r.money.map((x) => x.toFixed(0)).join(' / ').padStart(18)} | maxDD $${r.dd.toFixed(0)} lossRun ${r.worst}`);
          }
        }
        return;
      }
      const regimes: Array<[string, (st: Step) => boolean]> = [['ADX>=30', (st) => (st.adx ?? 0) >= 30], ['ADX>=25', (st) => (st.adx ?? 0) >= 25], ['ADX>=20', (st) => (st.adx ?? 0) >= 20], ['any ADX', () => true]];
      const hours: Array<[string, (st: Step) => boolean]> = [['all hours', () => true], ['London+NY', (st) => { const h = new Date(st.t * 1000).getUTCHours(); return h >= 7 && h < 20; }]];
      const rows: Array<{ name: string; train: number; test: number; parts: number[]; n: number; win: number; dd: number; worst: number; perDay: number }> = [];
      for (const min of [2, 3, 4, 5]) for (const align of ['aligned', 'notOpposite', 'none'] as const) for (const [gName, gate] of regimes) for (const [hName, hour] of hours) {
        const pick = (st: Step) => (gate(st) && hour(st) ? majority(min, align)(st) : null);
        for (const tp of [7, 10, 12, 15, 20]) for (const sl of [7, 10.5, 15]) {
          const r = run(pick, tp, sl);
          const all = r.n[0] + r.n[1] + r.n[2];
          if (all < 60) continue;
          rows.push({ name: `min ${min} | H1 ${align.padEnd(11)} | ${gName} | ${hName} | TP ${String(tp).padEnd(2)} SL ${String(sl).padEnd(4)}`,
            train: (r.money[0] + r.money[1]) / ((daysAll * 2) / 3), test: r.money[2] / (daysAll / 3), parts: r.money, n: all, win: Math.round((r.w / all) * 100), dd: r.dd, worst: r.worst, perDay: all / daysAll });
        }
      }
      // Trades of the live gold rule (min 4, H1 aligned, ADX>=25, TP 12 / SL 7), for combining with other studies.
      if (process.env.BT_DUMP) {
        const log: Array<{ t: number; end: number; net: number }> = [];
        run((st) => ((st.adx ?? 0) >= 25 ? majority(4, 'aligned')(st) : null), 12, 7, log);
        (await import('node:fs')).writeFileSync(process.env.BT_DUMP, JSON.stringify(log));
      }
      const show = (r: (typeof rows)[number]) => `${r.name} | n/day ${r.perDay.toFixed(1)} win ${r.win}% | TRAIN $${r.train.toFixed(2)}/day -> TEST $${r.test.toFixed(2)}/day | thirds $${r.parts.map((x) => x.toFixed(0)).join(' / ')} | maxDD $${r.dd.toFixed(0)} lossRun ${r.worst}`;
      const byTrain = [...rows].sort((x, y) => y.train - x.train);
      console.log(`--- OPT: ${daysAll.toFixed(0)} days, ${rows.length} setups, cost ${COST} per trade ---`);
      console.log('--- top 15 by TRAIN, with their unseen TEST result ---');
      for (const r of byTrain.slice(0, 15)) console.log(show(r));
      const top50 = byTrain.slice(0, 50);
      console.log(`--- of the 50 best on TRAIN: ${top50.filter((r) => r.test > 0).length} still profitable on TEST; average TRAIN $${(top50.reduce((x, r) => x + r.train, 0) / 50).toFixed(2)}/day -> TEST $${(top50.reduce((x, r) => x + r.test, 0) / 50).toFixed(2)}/day ---`);
      console.log(`--- all setups: ${rows.filter((r) => r.train > 0).length} profitable on TRAIN, ${rows.filter((r) => r.train > 0 && r.test > 0).length} on both ---`);
      console.log('--- steadiest: every third profitable, ranked by the worst third ---');
      for (const r of rows.filter((x) => x.parts.every((v) => v > 0)).sort((x, y) => Math.min(...y.parts) - Math.min(...x.parts)).slice(0, 15)) console.log(show(r));
      console.log('--- live now (min 4, no H1, ADX>=25, TP 7 SL 10.5) and with H1 ---');
      for (const r of rows.filter((x) => x.name.startsWith(`min ${process.env.BT_MIN ?? 4}`) && x.name.includes('ADX>=25') && x.name.includes('all hours') && (x.name.includes('TP 7  SL 10.5') || x.name.includes('TP 12 SL 7 ')) && !x.name.includes('notOpposite'))) console.log(show(r));
      return;
    }
    // Owner's question (Nov 2026): more signals at a small single target. Filters loosened one at a time.
    // One position at a time, single target, 0.01 lot, spread charged. IN = first two thirds, OUT = last third.
    if (!process.env.BT_PCT) {
      const cutF = steps[Math.floor((steps.length * 2) / 3)]!.i;
      const daysF = (base.at(-1)!.time - base[start].time) / 86_400;
      const pickF = (min: number, regimeMode: 'trend' | 'notRanging' | 'any', align: 'aligned' | 'notOpposite' | 'none' | 'aligned4' | 'sent') => (st: Step): Cand | null => {
        const regime = classifyRegime(st.adx);
        if (regimeMode === 'trend' && regime !== 'TRENDING') return null;
        if (regimeMode === 'notRanging' && regime === 'RANGING') return null;
        if (align === 'aligned4' || align === 'sent') {
          const c = majority(min, 'none')(st);
          if (!c) return null;
          if (align === 'aligned4') return st.higher4 === c.direction ? c : null;
          return (st.higherSent ?? 0) * (c.direction === 'BUY' ? 1 : -1) >= 60 ? c : null;
        }
        return majority(min, align)(st);
      };
      const freq = (name: string, pick: (st: Step) => Cand | null, tp: number, sl: number) => {
        const parts = [0, 1].map(() => ({ n: 0, w: 0, money: 0, bars: 0 }));
        let busyUntil = -1;
        for (const st of steps) {
          if (st.i <= busyUntil) continue;
          const c0 = pick(st);
          if (!c0) continue;
          const buy = c0.direction === 'BUY';
          let pnl: number | null = null, k = st.i + 1;
          for (; k < Math.min(base.length, st.i + 1 + MAX_BARS); k++) {
            const b = base[k];
            if (buy ? b.low <= c0.entry - sl : b.high >= c0.entry + sl) { pnl = -sl; break; }
            if (buy ? b.high >= c0.entry + tp : b.low <= c0.entry - tp) { pnl = tp; break; }
          }
          if (pnl == null) { k = Math.min(base.length - 1, st.i + MAX_BARS); pnl = buy ? base[k].close - c0.entry : c0.entry - base[k].close; }
          busyUntil = k;
          const part = parts[st.i < cutF ? 0 : 1]!;
          part.n++; part.money += pnl - SPREAD; part.bars += k - st.i; if (pnl > 0) part.w++;
        }
        const all = parts[0]!.n + parts[1]!.n, money = parts[0]!.money + parts[1]!.money, wins = parts[0]!.w + parts[1]!.w;
        const held = ((parts[0]!.bars + parts[1]!.bars) / Math.max(all, 1)) * sec / 60;
        console.log(`FREQ ${name.padEnd(30)} TP ${String(tp).padEnd(3)} SL ${String(sl).padEnd(5)} perDay=${(all / daysF).toFixed(1).padStart(4)} win=${String(Math.round((wins / Math.max(all, 1)) * 100)).padStart(3)}% perDay$=${(money / daysF).toFixed(2).padStart(6)} total$=${money.toFixed(0).padStart(5)} held=${held.toFixed(0).padStart(3)}min | IN $${parts[0]!.money.toFixed(0)} | OUT $${parts[1]!.money.toFixed(0)}`);
      };
      console.log(`--- FREQ: ${daysF.toFixed(0)} days ---`);
      const variants: Array<[string, (st: Step) => Cand | null]> = [
        ['A now: trend, H1 aligned, 4', pickF(4, 'trend', 'aligned')],
        ['I trend, H1 4 of 5 rules, 4', pickF(4, 'trend', 'aligned4')],
        ['J trend, H1 sentiment>=60, 4', pickF(4, 'trend', 'sent')],
        ['K trend, H1 4 of 5 rules, 3', pickF(3, 'trend', 'aligned4')],
        ['B trend, H1 not opposite, 4', pickF(4, 'trend', 'notOpposite')],
        ['C ADX>=20, H1 aligned, 4', pickF(4, 'notRanging', 'aligned')],
        ['D ADX>=20, H1 not opp, 4', pickF(4, 'notRanging', 'notOpposite')],
        ['E trend, no H1, 4', pickF(4, 'trend', 'none')],
        ['F trend, H1 not opposite, 3', pickF(3, 'trend', 'notOpposite')],
        ['G ADX>=20, H1 not opp, 3', pickF(3, 'notRanging', 'notOpposite')],
        ['H trend, H1 aligned, 3', pickF(3, 'trend', 'aligned')],
      ];
      // Owner's question (24 Nov 2026): which target and stop pay most on the best rule (trend + H1 aligned).
      if (process.env.BT_GRID) {
        console.log('--- GRID: TP / SL on trend + H1 aligned, one 0.01 position at a time ---');
        for (const [name, pick] of [['trend+H1, 4', pickF(4, 'trend', 'aligned')], ['trend+H1, 3', pickF(3, 'trend', 'aligned')]] as Array<[string, (st: Step) => Cand | null]>) {
          for (const tp of [5, 7, 10, 12, 15, 20]) for (const sl of [5, 7, 10.5, 15]) freq(name, pick, tp, sl);
        }
        return;
      }
      if (!process.env.BT_TRIGGER_ONLY) for (const [name, pick] of variants) for (const [tp, sl] of [[5, 7.5], [5, 10], [7, 10.5]] as Array<[number, number]>) freq(name, pick, tp, sl);
      // Owner's question (24 Nov 2026): catch a trend earlier than ADX 25. Gold live rule: no H1 check.
      // rising = ADX higher than two candles ago; spread = |+DI - -DI|; DI agrees = +DI above -DI for a buy.
      const trig = (min: number, gate: (st: Step, dir: 'BUY' | 'SELL') => boolean) => (st: Step): Cand | null => {
        const c = majority(min, 'none')(st);
        return c && gate(st, c.direction) ? c : null;
      };
      const a = (st: Step) => st.adx ?? 0;
      const rising = (st: Step) => st.adx != null && st.adxPrev != null && st.adx > st.adxPrev;
      const spread = (st: Step) => (st.pdi != null && st.mdi != null ? Math.abs(st.pdi - st.mdi) : 0);
      const agrees = (st: Step, dir: 'BUY' | 'SELL') => st.pdi != null && st.mdi != null && (dir === 'BUY' ? st.pdi > st.mdi : st.mdi > st.pdi);
      const triggers: Array<[string, (st: Step, dir: 'BUY' | 'SELL') => boolean]> = [
        ['A live: ADX>=25', (st) => a(st) >= 25],
        ['A2 ADX>=25 + DI agrees', (st, d) => a(st) >= 25 && agrees(st, d)],
        ['B1 ADX>=20 rising', (st) => a(st) >= 20 && rising(st)],
        ['B2 ADX>=20 rising, spread>=10', (st) => a(st) >= 20 && rising(st) && spread(st) >= 10],
        ['B3 ADX>=20 rising, DI agrees >=10', (st, d) => a(st) >= 20 && rising(st) && agrees(st, d) && spread(st) >= 10],
        ['B4 ADX>=22 rising, DI agrees >=10', (st, d) => a(st) >= 22 && rising(st) && agrees(st, d) && spread(st) >= 10],
        ['B5 ADX>=25 or B3', (st, d) => a(st) >= 25 || (a(st) >= 20 && rising(st) && agrees(st, d) && spread(st) >= 10)],
        ['B6 ADX>=20, DI agrees >=15', (st, d) => a(st) >= 20 && agrees(st, d) && spread(st) >= 15],
        ['C ADX>=20 (no extra)', (st) => a(st) >= 20],
      ];
      console.log('--- TRIGGER: earlier trend entry, min 4 of 8 strategies, no H1 ---');
      for (const [name, gate] of triggers) for (const [tp, sl] of [[7, 10.5], [5, 7.5]] as Array<[number, number]>) freq(name, trig(4, gate), tp, sl);
      console.log('--- TRIGGER, min 3 of 8 ---');
      for (const [name, gate] of triggers) freq(name + ' (3)', trig(3, gate), 7, 10.5);
      if (process.env.BT_FREQ_ONLY) return;
    }
    for (const st of strategies) {
      const id = st.id.replace('preset-', '');
      ladderRun(`only ${id}`, (s) => { const cnd = [...s.buys, ...s.sells].find((x) => x.id === id); return cnd && s.higher === cnd.direction ? cnd : null; });
    }
    console.log('--- each strategy alone ---');
    for (const st of strategies) {
      const id = st.id.replace('preset-', '');
      report(`only ${id}`, (s) => [...s.buys, ...s.sells].find((c) => c.id === id) ?? null);
    }
  }, 1_500_000);
});
