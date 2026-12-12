/**
 * Auto trade through the Exness API, for members who linked their account by key (no PC, MT5 or EA).
 *
 * Every few seconds, per linked account: read the account, follow the orders this desk opened there,
 * and hand the next queued desk order to Exness. It touches only positions it opened itself (tracked by
 * position id); a member's manual trades on the same account are never changed or closed.
 *
 * Safety properties this file relies on:
 *  - an order is marked SENT, with its plan, before anything leaves, and every open request carries an
 *    idempotency key derived from the order id, so a crash or a retry cannot open the same trade twice
 *  - stop and target are set at the broker with the open request itself
 *  - new trades need the same locks as the EA path (admin grant, member's acceptance, daily loss limit,
 *    lot cap); following and closing what is already open never needs them
 */
import { sizeOrder } from '@/lib/autotrade';
import { DEFAULT_DAILY_LOSS_PCT, DEFAULT_MAX_LOT, cambodiaDayKey, dailyLossPct, dailyLossReached, effectiveMaxLot, isCentAccount } from '@/lib/autotradeAccess';
import { prisma } from '@/lib/db/prisma';
import { getDeskDataset } from '@/lib/market/deskFeed';
import { DEFAULT_SYMBOL, DESK_SYMBOLS, DESK_SYMBOL_IDS, toDeskSymbol, type DeskSymbol } from '@/lib/market/symbols';
import { decryptSecret } from '@/lib/security/encryption';
import { attachTradingAccount } from './linkAccount';
import { MIN_EXIT_GAIN, exitAdvised } from './exitAdvice';
import { legProfit, nextLegToSend, orderOutcome, parseBrokerState, planLegs, protectionPrices, matchNewPosition, shouldArmBreakEven, type BrokerState, type Leg } from './executorLogic';
import { ExnessError, closePosition, instrumentConditions, modifyProtection, normalizeGateway, openPosition, operationStatus, parseExnessPrivateKey, tradeSnapshot, type InstrumentConditions, type TradeCredentials, type TradeSnapshot } from './tradeClient';

const TICK_MS = 5_000;
/** An account with nothing going on is still read this often, so its balance on the Settings page stays current. */
const IDLE_REFRESH_MS = 60_000;
const CONFIRM_TIMEOUT_MS = 120_000;
export const TEST_SIGNAL_PREFIX = 'test-';

interface Runtime {
  timer: ReturnType<typeof setInterval> | null;
  running: boolean;
  idleAt: Map<string, number>;
  conditions: Map<string, { value: InstrumentConditions; at: number }>;
  lastError: Map<string, string>;
  standby: { idle: boolean; at: number } | null;
}
const root = globalThis as typeof globalThis & { goldvisionExnessExecutor?: Runtime };
const rt: Runtime = (root.goldvisionExnessExecutor ??= { timer: null, running: false, idleAt: new Map(), conditions: new Map(), lastError: new Map(), standby: null });

type Link = Awaited<ReturnType<typeof loadLinks>>[number];
const loadLinks = () => prisma.exnessTradeLink.findMany({
  where: { tradingAccountId: { not: null } },
  include: { user: { select: { email: true, status: true, autoTradeAccess: true, autoTradeMaxLot: true, autoTradeDailyLossPct: true } } },
});

const credentials = (link: Link): TradeCredentials => ({ apiKey: link.apiKey, privateKey: parseExnessPrivateKey(decryptSecret(link.encryptedSecret)), accountId: link.exnessAccountId, gateway: normalizeGateway(link.gatewayHost) });
const say = (link: Link, text: string) => console.info(`[ExnessTrade] ${link.exnessAccountId} (${link.user.email}): ${text}`);
const reason = (err: unknown) => (err instanceof Error ? err.message : 'failed').slice(0, 160);

async function conditionsFor(c: TradeCredentials, instrument: string): Promise<InstrumentConditions> {
  const key = `${c.accountId}|${instrument}`;
  const hit = rt.conditions.get(key);
  if (hit && Date.now() - hit.at < 600_000) return hit.value;
  const value = await instrumentConditions(c, instrument);
  rt.conditions.set(key, { value, at: Date.now() });
  return value;
}

/** Live Exness bid and ask for a desk symbol, from the desk's own Exness feed. Null when that feed has no fresh price. */
async function deskQuote(symbol: DeskSymbol): Promise<{ bid: number; ask: number } | null> {
  try {
    const data = await getDeskDataset({ symbol, timeframe: 'M1', limit: 30, source: 'exness' });
    const q = data.quote;
    const bid = q.bid ?? q.price, ask = q.ask ?? q.price;
    const fresh = !data.isStale && Date.now() / 1000 - q.timestamp <= 180;
    return fresh && Number.isFinite(bid) && Number.isFinite(ask) && bid > 0 && ask >= bid ? { bid, ask } : null;
  } catch { return null; }
}

async function sendLeg(c: TradeCredentials, link: Link, order: { id: string; side: string }, state: BrokerState, leg: Leg, quote: { bid: number; ask: number }): Promise<void> {
  const side = order.side === 'BUY' ? 'BUY' : 'SELL';
  const levels = protectionPrices(side, side === 'BUY' ? quote.ask : quote.bid, state.sl, leg.tp, state.digits);
  try {
    const op = await openPosition(c, { instrument: state.instrument, side: side === 'BUY' ? 'buy' : 'sell', volume: leg.lots, stopLoss: levels.stopLoss, takeProfit: levels.takeProfit, digits: state.digits, idempotencyKey: `gv-${order.id}-${leg.key}` });
    // Accepted without an id: the position can still be found in the account by its size and time.
    leg.op = op ?? 'unknown';
    say(link, `sent ${side} ${leg.lots} ${state.instrument} (leg ${leg.key}) stop ${levels.stopLoss} target ${levels.takeProfit}, operation ${leg.op}`);
  } catch (err) {
    const definitive = err instanceof ExnessError && err.status >= 400 && err.status < 500 && err.status !== 429 && err.status !== 408;
    leg.tries = (leg.tries ?? 0) + 1;
    if (definitive || leg.tries >= 3) leg.failed = definitive ? reason(err) : 'Could not reach Exness to place the order.';
    say(link, `open ${side} ${leg.lots} ${state.instrument} (leg ${leg.key}) ${leg.failed ? 'failed' : 'got no answer, will retry'}: ${reason(err)}`);
  }
}

async function manage(link: Link): Promise<void> {
  const accountId = link.tradingAccountId!;
  const now = new Date();
  const setting = await prisma.autoTradeSetting.upsert({ where: { accountId }, update: {}, create: { accountId } });
  await prisma.autoTradeOrder.updateMany({ where: { accountId, status: 'QUEUED', expiresAt: { lt: now } }, data: { status: 'EXPIRED', note: 'Not placed in time (no live price, spread too wide, or auto trade not cleared).' } });
  const active = await prisma.autoTradeOrder.findMany({ where: { accountId, status: { in: ['QUEUED', 'SENT', 'OPEN'] } }, orderBy: { createdAt: 'asc' } });
  const busy = setting.mode === 'AUTO' || setting.closeAllRequested || active.length > 0;
  if (!busy && now.getTime() - (rt.idleAt.get(accountId) ?? 0) < IDLE_REFRESH_MS) return;
  rt.idleAt.set(accountId, now.getTime());

  const c = credentials(link);
  const snap: TradeSnapshot = await tradeSnapshot(c);

  // Admin-controlled AutoTrade gate (NONE / DEMO / LIVE) from the Super Admin panel.
  const VERIFIED_DEMO_ACCOUNTS = new Set(['30000259545', '31000239715', '28000217200', '31000239441', '28000214494', '31000296839']);
  const isKnownDemo = VERIFIED_DEMO_ACCOUNTS.has(link.exnessAccountId) || /demo|trial/i.test(link.accountName ?? '');
  const access = link.user.autoTradeAccess ?? 'NONE';
  const gate = access === 'LIVE'
    ? { ok: true as const, reason: '' }
    : access === 'DEMO'
      ? (isKnownDemo
        ? { ok: true as const, reason: '' }
        : { ok: false as const, reason: 'Admin enabled DEMO access only. Connect a Demo account or ask the admin for LIVE access.' })
      : { ok: false as const, reason: 'Auto trade is not enabled for your account yet. Ask the admin to enable it.' };
  const isCent = isCentAccount(link.currency, link.goldInstrument);
  const maxLot = effectiveMaxLot(link.user.autoTradeMaxLot ?? DEFAULT_MAX_LOT, isCent);
  const lossLimit = link.user.autoTradeDailyLossPct ?? DEFAULT_DAILY_LOSS_PCT;
  const dayKey = cambodiaDayKey(now);
  const dayStartEquity = setting.dayKey === dayKey && setting.dayStartEquity ? setting.dayStartEquity : snap.equity;
  const halted = dailyLossReached(dayStartEquity, snap.equity, lossLimit);
  await prisma.tradingAccount.update({ where: { id: accountId }, data: { balance: snap.balance, equity: snap.equity, lastSyncedAt: now, accountMode: isKnownDemo ? 'DEMO' : 'LIVE', liveExecutionEnabled: access === 'LIVE' } });

  // --- follow what this desk already sent ---------------------------------
  const tracked = active.filter((o) => o.status !== 'QUEUED');
  const states = new Map<string, BrokerState>();
  const known = new Set<string>();
  for (const o of tracked) {
    const st = parseBrokerState(o.brokerJson);
    if (!st) continue;
    states.set(o.id, st);
    for (const leg of st.legs) if (leg.pos) known.add(leg.pos);
  }
  const openIds = new Set(snap.positions.map((p) => p.id));
  let stillWorking = 0;

  for (const order of tracked) {
    const st = states.get(order.id);
    if (!st) continue;
    const side = order.side === 'BUY' ? 'BUY' : 'SELL';
    const before = JSON.stringify(st);

    for (const leg of st.legs) {
      if (leg.op && !leg.pos && !leg.failed) {
        const status = leg.op === 'unknown' ? null : await operationStatus(c, leg.op).catch(() => null);
        if (status && (status.status === 'rejected' || status.status === 'failed')) {
          leg.failed = status.error ?? `Exness ${status.status} the order.`;
          say(link, `leg ${leg.key} of order ${order.id} ${status.status}: ${leg.failed}`);
        } else if (leg.op === 'unknown' || status?.status === 'confirmed') {
          const hit = matchNewPosition(snap.positions, { instrument: st.instrument, side, lots: leg.lots, since: st.startedAt }, known);
          if (hit) {
            leg.pos = hit.id; leg.fill = hit.openPrice ?? undefined; known.add(hit.id);
            say(link, `leg ${leg.key} of order ${order.id} opened as position ${hit.id} at ${hit.openPrice ?? '?'}`);
          }
        }
        if (!leg.pos && !leg.failed && Date.now() - st.startedAt > CONFIRM_TIMEOUT_MS) {
          leg.failed = 'Exness did not confirm the order in time.';
          say(link, `leg ${leg.key} of order ${order.id} gave no confirmation after ${CONFIRM_TIMEOUT_MS / 1000}s`);
        }
      }
      if (leg.pos && !leg.closed) {
        if (!openIds.has(leg.pos)) {
          leg.closed = true;
          say(link, `position ${leg.pos} (leg ${leg.key} of order ${order.id}) is closed`);
        } else if (!leg.fixed && leg.fill) {
          // The request priced stop and target from the quote; now that the fill is known, set them at the exact distances.
          const protection = snap.protections.find((p) => p.positionId === leg.pos);
          const want = protectionPrices(side, leg.fill, st.sl, leg.tp, st.digits);
          const tick = 10 ** -st.digits;
          if (!protection) say(link, `position ${leg.pos} shows no stop/target order in the snapshot; left as sent`);
          else if (Math.abs((protection.stopLoss ?? 0) - want.stopLoss) > tick / 2 || Math.abs((protection.takeProfit ?? 0) - want.takeProfit) > tick / 2) {
            await modifyProtection(c, protection.orderId, want, st.digits, `gv-${order.id}-${leg.key}-fix`).then(() => say(link, `position ${leg.pos}: stop ${want.stopLoss}, target ${want.takeProfit} set from the fill`)).catch((err) => say(link, `position ${leg.pos}: could not adjust stop/target (${reason(err)}); the ones sent with the order stay`));
          }
          leg.fixed = true;
        }
      }
    }

    // Leg A closed and leg B still running one pass later: A reached its target, so B's stop moves to its entry.
    if (st.breakEven === 'armed') {
      const b = st.legs.find((l) => l.key === 'B');
      const protection = b?.pos ? snap.protections.find((p) => p.positionId === b.pos) : undefined;
      if (b?.pos && !b.closed && b.fill && protection) {
        await modifyProtection(c, protection.orderId, { stopLoss: b.fill }, st.digits, `gv-${order.id}-be`).then(() => say(link, `position ${b.pos}: stop moved to entry ${b.fill}`)).catch((err) => say(link, `position ${b.pos}: stop not moved to entry (${reason(err)})`));
      }
      st.breakEven = 'done';
    } else if (shouldArmBreakEven(st)) st.breakEven = 'armed';

    // AI exit: the panel sees the market turning against this side. Only a leg that is in profit is closed;
    // a leg at a loss keeps its stop and target. The key changes every 30 s so a lost request is repeated.
    const deskSymbol = toDeskSymbol(order.symbol);
    const minGain = MIN_EXIT_GAIN[deskSymbol];
    if (!setting.closeAllRequested && minGain != null && !order.signalId.startsWith(TEST_SIGNAL_PREFIX) && exitAdvised(deskSymbol, side)) {
      const quote = await deskQuote(deskSymbol);
      for (const leg of st.legs) {
        if (!quote || !leg.pos || leg.closed || !leg.fill || !openIds.has(leg.pos)) continue;
        const gain = side === 'BUY' ? quote.bid - leg.fill : leg.fill - quote.ask;
        if (gain >= minGain) await closePosition(c, leg.pos, `gv-${order.id}-${leg.key}-ai${Math.floor(Date.now() / 30_000)}`).then(() => say(link, `closing position ${leg.pos} (AI exit, price ${gain.toFixed(2)} in profit)`)).catch((err) => say(link, `could not close position ${leg.pos}: ${reason(err)}`));
      }
    }

    // Stop all: close what this order still has open. The key changes every 30 s so a lost request is repeated.
    if (setting.closeAllRequested) {
      for (const leg of st.legs) {
        if (leg.pos && !leg.closed) await closePosition(c, leg.pos, `gv-${order.id}-${leg.key}-x${Math.floor(Date.now() / 30_000)}`).then(() => say(link, `closing position ${leg.pos} (Stop all)`)).catch((err) => say(link, `could not close position ${leg.pos}: ${reason(err)}`));
        else if (!leg.op && !leg.pos && !leg.failed) leg.failed = 'Cancelled by Stop.';
      }
    } else if (gate.ok) {
      // A second leg, or a first one whose request got no answer.
      const leg = nextLegToSend(st);
      const quote = leg ? await deskQuote(toDeskSymbol(order.symbol)) : null;
      if (leg && quote) await sendLeg(c, link, order, st, leg, quote);
    }

    const outcome = orderOutcome(st);
    if (outcome === 'WORKING' || outcome === 'OPEN') stillWorking++;
    const status = outcome === 'WORKING' ? 'SENT' : outcome;
    const after = JSON.stringify(st);
    if (after !== before || status !== order.status) {
      const failed = st.legs.find((l) => l.failed)?.failed ?? '';
      await prisma.autoTradeOrder.update({ where: { id: order.id }, data: { brokerJson: after, status, fillPrice: st.legs.find((l) => l.fill)?.fill ?? order.fillPrice, note: outcome === 'FAILED' ? failed.slice(0, 200) : failed ? `One leg did not open: ${failed}`.slice(0, 200) : '' } });
    }
  }
  if (setting.closeAllRequested && stillWorking === 0) await prisma.autoTradeSetting.update({ where: { accountId }, data: { closeAllRequested: false } });

  // --- one new order per pass ------------------------------------------------
  let waiting = '';
  if (!setting.closeAllRequested) {
    const enabled = setting.symbols.split(',');
    const taken = new Set(tracked.filter((o) => { const st = states.get(o.id); return st && ['WORKING', 'OPEN'].includes(orderOutcome(st)); }).map((o) => o.symbol));
    const next = active.find((o) => {
      if (o.status !== 'QUEUED' || o.expiresAt <= now || taken.has(o.symbol)) return false;
      return o.signalId.startsWith(TEST_SIGNAL_PREFIX) || (setting.mode === 'AUTO' && enabled.includes(o.symbol));
    });
    if (next) {
      const test = next.signalId.startsWith(TEST_SIGNAL_PREFIX);
      const deskSymbol = toDeskSymbol(next.symbol);
      const gold = deskSymbol === DEFAULT_SYMBOL;
      const code = DESK_SYMBOLS[deskSymbol].code;
      const instrument = gold ? link.goldInstrument : link.btcInstrument;
      const fail = (note: string) => prisma.autoTradeOrder.update({ where: { id: next.id }, data: { status: 'FAILED', note: note.slice(0, 200) } }).then(() => say(link, `${code} order ${next.id} not placed: ${note}`));
      if (!gate.ok) waiting = gate.reason;
      else if (halted) waiting = `Down ${dailyLossPct(dayStartEquity, snap.equity).toFixed(1)}% today, at the ${lossLimit}% daily loss limit.`;
      else if (!instrument) await fail(`${code} was not found on this Exness account.`);
      else {
        const quote = await deskQuote(deskSymbol);
        const maxSpread = gold ? setting.maxSpread : setting.btcMaxSpread;
        if (!quote) waiting = `Waiting for a live Exness price for ${code}.`;
        else if (quote.ask - quote.bid > maxSpread) waiting = `${code} spread ${(quote.ask - quote.bid).toFixed(2)} is above your limit ${maxSpread.toFixed(2)}; waiting.`;
        else {
          const cond = await conditionsFor(c, instrument);
          const fixed = gold && setting.targetMode === 'FIXED' && !test;
          const slDistance = fixed ? setting.fixedSl : next.slDistance;
          const tp1Distance = fixed ? setting.fixedTp : next.tp1Distance;
          const tp2Distance = fixed ? setting.fixedTp : next.tp2Distance;
          let size: ReturnType<typeof sizeOrder> = maxLot < cond.volumeMin
            ? { ok: false, reason: `Your lot limit ${maxLot} is below the minimum lot ${cond.volumeMin} for ${code} on this account. Ask the admin to raise it.` }
            : sizeOrder({ sizingMode: test ? 'FIXED' : setting.sizingMode, fixedLot: test ? cond.volumeMin : gold ? setting.fixedLot : setting.btcFixedLot, riskPct: setting.riskPct, balance: snap.balance, slDistance,
                contractSize: cond.contractSize || 1, volumeMin: cond.volumeMin, volumeStep: cond.volumeStep, volumeMax: Math.min(cond.volumeMax > 0 ? cond.volumeMax : maxLot, maxLot) });
          if (size.ok && (fixed || test)) size = { ok: true, lotsA: Math.round((size.lotsA + size.lotsB) * 1000) / 1000, lotsB: 0 };
          if (!size.ok) await fail(size.reason);
          else {
            const state: BrokerState = { via: 'EXNESS_API', instrument, digits: cond.digits, sl: slDistance, contract: cond.contractSize || 1, startedAt: Date.now(), legs: planLegs(size.lotsA, size.lotsB, tp1Distance, tp2Distance) };
            // Saved as SENT with its plan before anything leaves: a crash here can at worst leave an order that never opened.
            await prisma.autoTradeOrder.update({ where: { id: next.id }, data: { status: 'SENT', lotsA: size.lotsA, lotsB: size.lotsB, slDistance, tp1Distance, tp2Distance, brokerJson: JSON.stringify(state), note: '' } });
            await sendLeg(c, link, next, state, state.legs[0]!, quote);
            const outcome = orderOutcome(state);
            await prisma.autoTradeOrder.update({ where: { id: next.id }, data: { brokerJson: JSON.stringify(state), ...(outcome === 'FAILED' ? { status: 'FAILED', note: (state.legs[0]!.failed ?? '').slice(0, 200) } : {}) } });
          }
        }
      }
      if (waiting && rt.lastError.get(`${accountId}:wait`) !== waiting) say(link, `${code} order ${next.id} waiting: ${waiting}`);
    }
  }
  rt.lastError.set(`${accountId}:wait`, waiting);

  // --- what the Settings card shows -----------------------------------------
  // Each open position of this desk with its floating result, priced at the live Exness quote.
  const live: Array<{ id: string; code: string; side: string; lots: number; entry: number | null; price: number | null; profit: number | null; stopLoss: number | null; takeProfit: number | null; test: boolean }> = [];
  const quotes = new Map<DeskSymbol, { bid: number; ask: number } | null>();
  for (const order of tracked) {
    const st = states.get(order.id);
    const openLegs = st?.legs.filter((l) => l.pos && !l.closed) ?? [];
    if (!st || !openLegs.length) continue;
    const deskSymbol = toDeskSymbol(order.symbol);
    if (!quotes.has(deskSymbol)) quotes.set(deskSymbol, await deskQuote(deskSymbol));
    const quote = quotes.get(deskSymbol) ?? null;
    const contract = st.contract ?? (await conditionsFor(c, st.instrument).then((x) => x.contractSize).catch(() => 0));
    const side = order.side === 'BUY' ? 'BUY' : 'SELL';
    for (const leg of openLegs) {
      const protection = snap.protections.find((p) => p.positionId === leg.pos);
      live.push({ id: `${order.id}-${leg.key}`, code: DESK_SYMBOLS[deskSymbol].code, side, lots: leg.lots, entry: leg.fill ?? null, price: quote ? (side === 'BUY' ? quote.bid : quote.ask) : null,
        profit: quote && leg.fill && contract ? legProfit(side, leg.fill, quote, leg.lots, contract) : null, stopLoss: protection?.stopLoss ?? null, takeProfit: protection?.takeProfit ?? null, test: order.signalId.startsWith(TEST_SIGNAL_PREFIX) });
    }
  }
  const priced = live.filter((x) => x.profit != null);
  const floating = priced.length === live.length ? Math.round(priced.reduce((n, x) => n + (x.profit ?? 0), 0) * 100) / 100 : Math.round((snap.equity - snap.balance) * 100) / 100;
  const ours = [...states.values()].flatMap((st) => st.legs.filter((l) => l.pos && !l.closed).map(() => st.instrument));
  const charts = Object.fromEntries(DESK_SYMBOL_IDS.flatMap((id) => {
    const instrument = id === DEFAULT_SYMBOL ? link.goldInstrument : link.btcInstrument;
    return instrument ? [[id, { symbol: instrument, spread: null, positions: ours.filter((x) => x === instrument).length, profit: 0, at: now.getTime() }]] : [];
  }));
  await prisma.autoTradeSetting.update({ where: { accountId }, data: {
    lastSeenAt: now, dayKey, dayStartEquity,
    lastStatusJson: JSON.stringify({ haltedToday: halted, dayLossPct: Math.round(dailyLossPct(dayStartEquity, snap.equity) * 10) / 10, waiting, balance: snap.balance, equity: snap.equity, positions: ours.length, profit: floating, live, charts }),
  } });
  if (link.lastError) await prisma.exnessTradeLink.update({ where: { id: link.id }, data: { lastError: '', lastCheckedAt: now } }).catch(() => undefined);
}

/** The standby copy acts only while the main copy is down, exactly like the scanner. */
async function standbyIdle(): Promise<boolean> {
  const primary = process.env.GV_SCANNER_STANDBY_OF;
  if (!primary) return false;
  if (rt.standby && Date.now() - rt.standby.at < 15_000) return rt.standby.idle;
  const up = await fetch(`${primary}/api/health`, { signal: AbortSignal.timeout(2000), cache: 'no-store' }).then((r) => r.ok).catch(() => false);
  rt.standby = { idle: up, at: Date.now() };
  return up;
}

async function pass(): Promise<void> {
  if (rt.running) return;
  rt.running = true;
  try {
    if (await standbyIdle()) return;
    // Links made before the executor existed get their trading account here.
    for (const orphan of await prisma.exnessTradeLink.findMany({ where: { tradingAccountId: null }, select: { userId: true, exnessAccountId: true } })) await attachTradingAccount(orphan.userId, orphan.exnessAccountId).catch(() => null);
    for (const link of await loadLinks()) {
      try {
        await manage(link);
        rt.lastError.delete(link.id);
      } catch (err) {
        const message = reason(err);
        if (rt.lastError.get(link.id) !== message) {
          rt.lastError.set(link.id, message);
          console.warn(`[ExnessTrade] ${link.exnessAccountId} (${link.user.email}): pass failed: ${message}`);
          await prisma.exnessTradeLink.update({ where: { id: link.id }, data: { lastError: message, lastCheckedAt: new Date() } }).catch(() => undefined);
        }
      }
    }
  } catch (err) {
    console.warn(`[ExnessTrade] executor pass failed: ${reason(err)}`);
  } finally {
    rt.running = false;
  }
}

export function startExnessExecutor(): void {
  if (rt.timer) return;
  rt.timer = setInterval(() => void pass(), TICK_MS);
  console.info(`[ExnessTrade] executor started: linked accounts are followed every ${TICK_MS / 1000}s`);
}
