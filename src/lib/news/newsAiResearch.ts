import { z } from 'zod';
import { chatCompletionsUrl, extractJsonObject } from '@/lib/ai/groqService';
import { keyOk, keyOrder, keyRateLimited, keyRejected, retryAfterSeconds } from '@/lib/ai/keyPool';
import { loadPanelMembers } from '@/lib/ai/panel';
import { activeFeed, getDeskDataset } from '@/lib/market/deskFeed';
import { DEFAULT_SYMBOL, type DeskSymbol } from '@/lib/market/symbols';
import { cambodiaTime, getCalendar, getHeadlines, type EconEvent, type Headline } from '@/lib/news/newsService';
import type { OHLCVCandle } from '@/types/market';

export type PreNewsDirection = 'BUY' | 'SELL' | 'WAIT';

export interface PreNewsTarget {
  event: EconEvent;
  /** Other USD events releasing at the exact same timestamp (e.g. NFP + Unemployment + Avg Hourly Earnings). */
  bundle: EconEvent[];
  minutesUntil: number;
  inTenMinWindow: boolean;
}

export interface PreNewsResearchResult {
  symbol: DeskSymbol;
  event: EconEvent | null;
  bundleTitles: string[];
  minutesUntil: number | null;
  inTenMinWindow: boolean;
  direction: PreNewsDirection;
  confidence: number;
  biasLabel: string;
  entry: number | null;
  stopLoss: number | null;
  tp1: number | null;
  tp2: number | null;
  summaryEn: string;
  summaryKm: string;
  bullishScenario: string;
  bearishScenario: string;
  keyDrivers: string[];
  riskNote: string;
  provider: string;
  model: string;
  generatedAt: number;
  livePrice: number | null;
}

const AiResearchSchema = z.object({
  direction: z.enum(['BUY', 'SELL', 'WAIT']),
  confidence: z.number().min(0).max(100),
  biasLabel: z.string().min(2).max(120),
  summaryEn: z.string().min(10).max(900),
  summaryKm: z.string().min(5).max(900).optional(),
  bullishScenario: z.string().min(5).max(400),
  bearishScenario: z.string().min(5).max(400),
  keyDrivers: z.array(z.string().min(2).max(200)).min(1).max(5),
  riskNote: z.string().min(5).max(300).optional(),
});

const CACHE_TTL_MS = 5 * 60_000;
const root = globalThis as typeof globalThis & {
  goldvisionNewsAiCache?: Map<string, { value: PreNewsResearchResult; at: number }>;
};
const researchCache = (root.goldvisionNewsAiCache ??= new Map());

/** Finds the next upcoming High-Impact USD release (or Medium USD fallback) and checks the T-10m trigger window. */
export function findPreNewsTarget(events: readonly EconEvent[], nowSec = Math.floor(Date.now() / 1000)): PreNewsTarget | null {
  const upcomingHigh = events
    .filter((e) => e.currency === 'USD' && e.impact === 'High' && e.time >= nowSec - 120)
    .sort((a, b) => a.time - b.time);
  const upcomingMed = events
    .filter((e) => e.currency === 'USD' && e.impact === 'Medium' && e.time >= nowSec - 120)
    .sort((a, b) => a.time - b.time);

  const primary = upcomingHigh[0] ?? upcomingMed[0];
  if (!primary) return null;

  const bundle = events.filter(
    (e) => e.currency === 'USD' && Math.abs(e.time - primary.time) <= 60 && (e.impact === 'High' || e.impact === 'Medium'),
  );
  const minutesUntil = Math.round((primary.time - nowSec) / 60);
  const inTenMinWindow = minutesUntil <= 10 && minutesUntil >= -2;
  return { event: primary, bundle, minutesUntil, inTenMinWindow };
}

function calcEma(values: readonly number[], period: number): number {
  if (!values.length) return 0;
  const k = 2 / (period + 1);
  let e = values[0]!;
  for (let i = 1; i < values.length; i++) e = values[i]! * k + e * (1 - k);
  return e;
}

function calcAtr(candles: readonly OHLCVCandle[], period = 14): number {
  if (candles.length < 2) return 0;
  let a = 0;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]!;
    const tr = i === 0
      ? c.high - c.low
      : Math.max(c.high - c.low, Math.abs(c.high - candles[i - 1]!.close), Math.abs(c.low - candles[i - 1]!.close));
    a = i < period ? (a * i + tr) / (i + 1) : (a * (period - 1) + tr) / period;
  }
  return a;
}

function calcRsi(closes: readonly number[], period = 14): number {
  if (closes.length < 2) return 50;
  let g = 0;
  let l = 0;
  for (let i = 1; i < closes.length; i++) {
    const d = closes[i]! - closes[i - 1]!;
    const u = Math.max(d, 0);
    const dn = Math.max(-d, 0);
    if (i <= period) { g += u / period; l += dn / period; }
    else { g = (g * (period - 1) + u) / period; l = (l * (period - 1) + dn) / period; }
  }
  return l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l);
}

/** Computes ATR-clamped SL / TP1 (1.5R) / TP2 (3.0R) for a pre-news signal so levels stay disciplined. */
export function buildPreNewsLevels(
  symbol: DeskSymbol,
  direction: PreNewsDirection,
  price: number | null,
  atrM15: number,
): { entry: number | null; stopLoss: number | null; tp1: number | null; tp2: number | null } {
  if (direction === 'WAIT' || price == null || !(price > 0)) {
    return { entry: null, stopLoss: null, tp1: null, tp2: null };
  }
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const isBtc = symbol === 'BTC/USD';
  const minSl = isBtc ? price * 0.008 : 8;
  const maxSl = isBtc ? price * 0.022 : 18;
  const risk = Math.max(minSl, Math.min(maxSl, atrM15 > 0 ? atrM15 * 1.6 : (minSl + maxSl) / 2));
  const buy = direction === 'BUY';
  return {
    entry: r2(price),
    stopLoss: r2(buy ? price - risk : price + risk),
    tp1: r2(buy ? price + 1.5 * risk : price - 1.5 * risk),
    tp2: r2(buy ? price + 3.0 * risk : price - 3.0 * risk),
  };
}

const SYSTEM_PROMPT = `You are an institutional macro & technical trading analyst preparing a Pre-News Research Brief (10 minutes before a major economic release).
You are given:
1. Upcoming USD economic release(s) with forecast and previous values.
2. Latest real market headlines.
3. Live technical snapshot (price, H1/M15 EMAs, RSI, ATR).

Rules:
- Be objective and disciplined. Only output BUY or SELL when macro headlines + forecast expectations + H1/M15 technical bias align cleanly. If the news is highly uncertain / binary coin-flip or technicals conflict, output WAIT with lower confidence.
- Keep summaryKm in natural, clear Khmer (áž—áž¶ážŸáž¶ážáŸ’áž˜áŸ‚ážš) summarizing the pre-news research and signal bias.
- Keep bullishScenario and bearishScenario concrete (e.g., "Actual below forecast -> weaker USD -> Gold rallies").
- Return ONLY a single valid JSON object matching this exact schema:
{
  "direction": "BUY" | "SELL" | "WAIT",
  "confidence": 0-100,
  "biasLabel": "short 3-8 word label",
  "summaryEn": "2-3 concise sentences",
  "summaryKm": "2-3 concise sentences in Khmer",
  "bullishScenario": "1 concise sentence",
  "bearishScenario": "1 concise sentence",
  "keyDrivers": ["driver 1", "driver 2", "driver 3"],
  "riskNote": "1 concise risk warning about news spread/slippage"
}`;

async function queryAiPanelForNews(payload: unknown): Promise<{ parsed: z.infer<typeof AiResearchSchema>; provider: string; model: string } | null> {
  const members = await loadPanelMembers();
  for (const member of members) {
    const scope = `panel:${member.slot}`;
    const keys = keyOrder(scope, member.keys);
    const isGemini = /generativelanguage\.googleapis\.com/.test(member.baseUrl);
    const isOpenAi = /\/\/api\.openai\.com\//.test(member.baseUrl + '/');
    const isAnthropic = /\/\/api\.anthropic\.com\//.test(member.baseUrl + '/');

    for (const key of keys) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 22_000);
      try {
        const res = await fetch(chatCompletionsUrl(member.baseUrl), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
          body: JSON.stringify({
            model: member.modelId,
            ...(isOpenAi ? { max_completion_tokens: 1800 } : { temperature: 0.25, max_tokens: isAnthropic ? 1800 : 1200 }),
            ...(isGemini || isOpenAi ? { response_format: { type: 'json_object' } } : {}),
            messages: [
              { role: 'system', content: SYSTEM_PROMPT },
              { role: 'user', content: JSON.stringify(payload) },
            ],
          }),
          signal: controller.signal,
          cache: 'no-store',
        });
        clearTimeout(timer);
        if (!res.ok) {
          if (res.status === 429) keyRateLimited(scope, key, retryAfterSeconds(res.headers));
          else if (res.status === 401 || res.status === 403) keyRejected(scope, key);
          continue;
        }
        const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
        const content = json.choices?.[0]?.message?.content;
        if (!content) continue;
        const rawObj = extractJsonObject(content);
        const parsed = AiResearchSchema.safeParse(rawObj);
        if (parsed.success) {
          keyOk(scope, key);
          return { parsed: parsed.data, provider: member.label, model: member.modelId };
        }
      } catch {
        clearTimeout(timer);
      }
    }
  }
  return null;
}

export function getCachedPreNewsResearch(symbol: DeskSymbol, eventId?: string): PreNewsResearchResult | null {
  const key = `${symbol}:${eventId ?? 'next'}`;
  const hit = researchCache.get(key);
  if (!hit || Date.now() - hit.at > CACHE_TTL_MS) return null;
  return hit.value;
}

export async function runPreNewsAiResearch(options: {
  symbol?: DeskSymbol;
  eventId?: string;
  force?: boolean;
}): Promise<PreNewsResearchResult> {
  const symbol: DeskSymbol = options.symbol ?? DEFAULT_SYMBOL;
  const nowSec = Math.floor(Date.now() / 1000);
  const [events, headlines] = await Promise.all([getCalendar(), getHeadlines()]);

  let target = findPreNewsTarget(events, nowSec);
  if (options.eventId) {
    const picked = events.find((e) => e.id === options.eventId);
    if (picked) {
      const minutesUntil = Math.round((picked.time - nowSec) / 60);
      target = {
        event: picked,
        bundle: events.filter((e) => e.currency === picked.currency && Math.abs(e.time - picked.time) <= 60),
        minutesUntil,
        inTenMinWindow: minutesUntil <= 10 && minutesUntil >= -2,
      };
    }
  }

  const cacheKey = `${symbol}:${target?.event.id ?? 'next'}`;
  if (!options.force) {
    const cached = researchCache.get(cacheKey);
    if (cached && Date.now() - cached.at <= CACHE_TTL_MS) {
      return {
        ...cached.value,
        minutesUntil: target ? target.minutesUntil : cached.value.minutesUntil,
        inTenMinWindow: target ? target.inTenMinWindow : false,
      };
    }
  }

  let livePrice: number | null = null;
  let h1Bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' = 'NEUTRAL';
  let m15Rsi = 50;
  let m15Atr = 0;
  try {
    const feed = await activeFeed(symbol);
    const [m15Ds, h1Ds] = await Promise.all([
      getDeskDataset({ symbol, timeframe: 'M15', source: feed, limit: 80 }),
      getDeskDataset({ symbol, timeframe: 'H1', source: feed, limit: 80 }),
    ]);
    const m15 = m15Ds.candles;
    const h1 = h1Ds.candles;
    if (m15.length >= 20) {
      livePrice = m15.at(-1)!.close;
      m15Rsi = Math.round(calcRsi(m15.map((c) => c.close), 14) * 10) / 10;
      m15Atr = Math.round(calcAtr(m15, 14) * 100) / 100;
    }
    if (h1.length >= 50) {
      const h1Closes = h1.map((c) => c.close);
      const e20 = calcEma(h1Closes, 20);
      const e50 = calcEma(h1Closes, 50);
      const last = h1Closes.at(-1)!;
      if (last > e20 && e20 > e50) h1Bias = 'BULLISH';
      else if (last < e20 && e20 < e50) h1Bias = 'BEARISH';
    }
  } catch {
    // Keep going with macro-only context
  }

  const relevantHeadlines: Headline[] = headlines
    .filter((h) => (symbol === 'BTC/USD' ? h.topic === 'crypto' || h.topic === 'macro' : h.topic !== 'crypto'))
    .slice(0, 10);

  const aiPayload = {
    symbol,
    cambodiaNow: cambodiaTime(nowSec),
    targetEvent: target
      ? {
          title: target.event.title,
          currency: target.event.currency,
          impact: target.event.impact,
          releaseTimeCambodia: cambodiaTime(target.event.time),
          minutesUntil: target.minutesUntil,
          forecast: target.event.forecast || 'n/a',
          previous: target.event.previous || 'n/a',
          concurrentEvents: target.bundle.map((b) => ({
            title: b.title,
            impact: b.impact,
            forecast: b.forecast || 'n/a',
            previous: b.previous || 'n/a',
          })),
        }
      : null,
    technicalSnapshot: {
      livePrice,
      h1Bias,
      m15Rsi,
      m15Atr,
    },
    recentHeadlines: relevantHeadlines.map((h) => ({
      title: h.title,
      source: h.source,
      minutesAgo: Math.max(0, Math.round((nowSec - h.time) / 60)),
    })),
  };

  const aiReply = await queryAiPanelForNews(aiPayload);

  let direction: PreNewsDirection = 'WAIT';
  let confidence = 55;
  let biasLabel = target ? `Pre-News Watch: ${target.event.title}` : 'Macro & Technical Watch';
  let summaryEn = '';
  let summaryKm = '';
  let bullishScenario = 'Weaker-than-forecast USD data typically weakens the dollar and lifts Gold/BTC.';
  let bearishScenario = 'Stronger-than-forecast USD data typically strengthens the dollar and pressures Gold/BTC.';
  let keyDrivers: string[] = relevantHeadlines.slice(0, 3).map((h) => h.title);
  let riskNote = 'High-impact news causes sudden spread widening and slippage. Use small lot sizes and strict SL.';
  let provider = 'Deterministic Macro Engine';
  let model = 'technical-macro-fallback';

  if (aiReply) {
    const p = aiReply.parsed;
    direction = p.direction;
    confidence = Math.round(p.confidence);
    biasLabel = p.biasLabel;
    summaryEn = p.summaryEn;
    summaryKm = p.summaryKm || p.summaryEn;
    bullishScenario = p.bullishScenario;
    bearishScenario = p.bearishScenario;
    keyDrivers = p.keyDrivers;
    riskNote = p.riskNote || riskNote;
    provider = aiReply.provider;
    model = aiReply.model;
  } else {
    if (h1Bias === 'BULLISH' && m15Rsi >= 45 && m15Rsi <= 66) {
      direction = 'BUY';
      confidence = 64;
      biasLabel = 'Bullish Pre-News Structure';
    } else if (h1Bias === 'BEARISH' && m15Rsi <= 55 && m15Rsi >= 34) {
      direction = 'SELL';
      confidence = 64;
      biasLabel = 'Bearish Pre-News Structure';
    }
    const evLabel = target ? `${target.event.title} (Fcst ${target.event.forecast || '-'} vs Prev ${target.event.previous || '-'})` : 'upcoming USD macro flow';
    summaryEn = `Pre-news technical bias on ${symbol} is ${h1Bias} (M15 RSI ${m15Rsi}, ATR ${m15Atr}) ahead of ${evLabel}. Expect two-way volatility at release.`;
    summaryKm = `áž“áž·áž“áŸ’áž“áž¶áž€áž¶ážšáž”áž…áŸ’áž…áŸáž€áž‘áŸážŸáž˜áž»áž“áž–áŸážáŸŒáž˜áž¶áž“ážŸáž˜áŸ’ážšáž¶áž”áŸ‹ ${symbol} áž‚ážº ${h1Bias} (M15 RSI ${m15Rsi}) áž˜áž»áž“áž–áŸáž›áž…áŸáž‰ ${evLabel}áŸ” áž”áŸ’ážšáž™áŸážáŸ’áž“áž€áž¶ážšážšáŸ†áž‡áž½áž›ážáž˜áŸ’áž›áŸƒážáŸ’áž›áž¶áŸ†áž„ áž“áž·áž„ Spread áž’áŸ†áž–áŸáž›áž…áŸáž‰áž–áŸážáŸŒáž˜áž¶áž“áŸ”`;
  }

  const levels = buildPreNewsLevels(symbol, direction, livePrice, m15Atr);
  const result: PreNewsResearchResult = {
    symbol,
    event: target?.event ?? null,
    bundleTitles: target ? target.bundle.map((b) => b.title) : [],
    minutesUntil: target?.minutesUntil ?? null,
    inTenMinWindow: target?.inTenMinWindow ?? false,
    direction,
    confidence,
    biasLabel,
    ...levels,
    summaryEn,
    summaryKm,
    bullishScenario,
    bearishScenario,
    keyDrivers: keyDrivers.length ? keyDrivers : ['Monitoring live USD macro headlines and technical levels.'],
    riskNote,
    provider,
    model,
    generatedAt: nowSec,
    livePrice,
  };

  researchCache.set(cacheKey, { value: result, at: Date.now() });
  return result;
}
