import { z } from 'zod';
import { prisma } from '@/lib/db/prisma';
import { getServerEnv } from '@/lib/env';
import { recordProviderOutcome, resolveProviderCredential } from '@/lib/security/secretVault';
import { AIAnalysisResult, GroqAIResponse, GroqAIResponseSchema } from '@/types/ai';
import { CalculatedIndicators } from '@/types/indicators';
import { OHLCVCandle, Timeframe } from '@/types/market';
import { TechnicalSignal } from '@/types/signal';
import { StrategyConfig } from '@/types/strategy';
import { validateSignalPriceGeometry } from '../signals/validator';
import { redactSecrets, safeLog } from '../security/sanitize';
import { keyOk, keyOrder, keyPosition, keyRateLimited, keyRejected, retryAfterSeconds } from './keyPool';

const DEFAULT_AI_BASE_URL = 'https://api.groq.com/openai/v1';
export function chatCompletionsUrl(baseUrl?: string | null): string {
  return (baseUrl?.trim() || DEFAULT_AI_BASE_URL).replace(/\/+$/, '') + '/chat/completions';
}
/** Some OpenAI-compatible models wrap JSON in markdown fences or add prose; keep only the object. */
export function extractJsonObject(raw: string): unknown {
  const fenced = raw.replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '');
  const start = fenced.indexOf('{');
  const end = fenced.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('AI response did not contain a JSON object.');
  return JSON.parse(fenced.slice(start, end + 1));
}

export interface GroqAnalysisInput {
  symbol?: string;
  timeframe: Timeframe;
  candles: OHLCVCandle[];
  indicators: CalculatedIndicators;
  strategy: StrategyConfig;
  technicalSignal: TechnicalSignal;
  providerName: string;
  isDemoData: boolean;
  isStale: boolean;
  reasoningEffort?: 'medium' | 'high';
  multiTimeframe?: unknown;
  /** Scheduled economic releases near now, already trimmed for the prompt. */
  economicEvents?: unknown;
  /** The price trading now. The candles stop at the last closed one, which can be several dollars away. */
  livePrice?: number;
  /** Upper limit for the whole report, in ms. A page request must answer before the proxy gives up (30 s). */
  budgetMs?: number;
}

/**
 * Prepares a compact, token-efficient market snapshot for Groq LLM consumption.
 */
export function buildCompactMarketSnapshot(input: GroqAnalysisInput) {
  const { timeframe, candles, indicators, strategy, technicalSignal, providerName, isDemoData } =
    input;
  const s = indicators.summary;
  const recentCandles = candles.slice(-8).map((c) => ({
    timeUtc: new Date(c.time * 1000).toISOString(),
    o: c.open,
    h: c.high,
    l: c.low,
    c: c.close,
  }));

  return {
    symbol: input.symbol ?? 'XAU/USD',
    multiTimeframe: input.multiTimeframe,
    economicEvents: input.economicEvents,
    timeframe,
    providerName,
    isDemoData,
    // Speak about the price trading now; the closed candle's close is kept for reference.
    latestPrice: input.livePrice ?? s.lastClose,
    lastClosedCandleClose: s.lastClose,
    indicators: {
      ema9: s.ema9,
      ema21: s.ema21,
      ema50: s.ema50,
      ema200: s.ema200,
      rsi14: s.rsi14,
      macd: s.macd,
      stochastic: s.stochastic,
      adx14: s.adx14,
      atr14: s.atr14,
      bollinger: s.bollinger,
      supertrend: s.supertrend,
      trendBias: s.trendBias,
      emaAlignment: s.emaAlignment,
      volatilityRegime: s.volatilityRegime,
      marketStructureTrend: s.marketStructureTrend,
      nearestSupport: s.nearestSupport,
      nearestResistance: s.nearestResistance,
    },
    selectedStrategy: {
      name: strategy.name,
      description: strategy.description,
      minConfirmations: strategy.minimumConfirmations,
      minRiskReward: strategy.minRiskReward,
    },
    deterministicEngineResult: {
      direction: technicalSignal.direction,
      entry: technicalSignal.entry,
      stopLoss: technicalSignal.stopLoss,
      tp1: technicalSignal.tp1,
      tp2: technicalSignal.tp2,
      tp3: technicalSignal.tp3,
      riskRewardTp2: technicalSignal.riskRewardTp2,
      passedConfirmations: technicalSignal.confirmations.map(
        (c) => `${c.label}: ${c.actualValue}`
      ),
      failedConditions: technicalSignal.failedConditions.map(
        (c) => `${c.label}: ${c.actualValue} (expected ${c.expectedValue})`
      ),
    },
    recentCandles,
  };
}

/**
 * Generates a deterministic bilingual fallback response when data is stale/incomplete
 * or when GROQ_API_KEY is not configured in the local environment.
 */
function buildDeterministicBilingualFallback(
  input: GroqAnalysisInput,
  reasonNote: string
): GroqAIResponse {
  const { indicators, strategy, technicalSignal, timeframe, isStale } = input;
  const s = indicators.summary;

  if (isStale || input.candles.length < 30) {
    return {
      direction: 'NO_TRADE',
      marketTrend: 'NEUTRAL',
      marketOverview: {
        en: `Market data for ${input.symbol ?? 'XAU/USD'} on ${timeframe} is currently stale or incomplete. Actionable trade proposals are suspended until validated candles are restored.`,
        km: `ទិន្នន័យទីផ្សារសម្រាប់ ${input.symbol ?? 'XAU/USD'} នៅលើ ${timeframe} បច្ចុប្បន្នមិនទាន់ថ្មី ឬមិនគ្រប់គ្រាន់ទេ។ ការផ្តល់សញ្ញាជួញដូរត្រូវបានផ្អាកជាបណ្តោះអាសន្ន។`,
      },
      selectedStrategyAssessment: {
        en: `Strategy "${strategy.name}" cannot be safely evaluated on stale data.`,
        km: `យុទ្ធសាស្ត្រ "${strategy.name}" មិនអាចវាយតម្លៃដោយសុវត្ថិភាពលើទិន្នន័យចាស់បានទេ។`,
      },
      technicalConfirmations: [],
      entry: null,
      stopLoss: null,
      tp1: null,
      tp2: null,
      tp3: null,
      riskReward: null,
      confidenceCategory: 'NO_SETUP',
      bullishScenario: {
        en: 'Await fresh market data and a confirmed close above nearest resistance.',
        km: 'រង់ចាំទិន្នន័យទីផ្សារថ្មី និងការបិទទៀនពីលើតំបន់ Resistance ជិតបំផុត។',
      },
      bearishScenario: {
        en: 'Await fresh market data and a confirmed breakdown below nearest support.',
        km: 'រង់ចាំទិន្នន័យទីផ្សារថ្មី និងការធ្លាក់ចុះក្រោមតំបន់ Support ជិតបំផុត។',
      },
      invalidationConditions: ['Stale or incomplete market data feed.'],
      riskExplanation: {
        en: `Data freshness guard triggered (${reasonNote}). Never execute trades on delayed or incomplete feeds.`,
        km: `ប្រព័ន្ធការពារទិន្នន័យបានដំណើរការ (${reasonNote})។ មិនត្រូវជួញដូរនៅពេលទិន្នន័យយឺតយ៉ាវឡើយ។`,
      },
    };
  }

  const sig = technicalSignal;
  const priceStr = s.lastClose.toFixed(5);
  const rsiStr = s.rsi14 !== null ? s.rsi14.toFixed(1) : 'N/A';
  const atrStr = s.atr14 !== null ? s.atr14.toFixed(5) : 'N/A';
  const supStr = s.nearestSupport !== null ? `${s.nearestSupport.toFixed(5)}` : 'N/A';
  const resStr = s.nearestResistance !== null ? `${s.nearestResistance.toFixed(5)}` : 'N/A';

  return {
    direction: sig.direction,
    marketTrend: s.trendBias,
    marketOverview: {
      en: `${input.symbol ?? 'XAU/USD'} (${timeframe}) is trading at ${priceStr} with a ${s.trendBias.replace('_', ' ')} bias (${s.emaAlignment.replace('_', ' ')}). RSI(14) stands at ${rsiStr} and ATR(14) volatility is ${atrStr} (${s.volatilityRegime}). Key structure levels: Support ${supStr} | Resistance ${resStr}.`,
      km: `${input.symbol ?? 'XAU/USD'} (${timeframe}) កំពុងជួញដូរនៅតម្លៃ ${priceStr} ក្នុងនិន្នាការ ${s.trendBias.replace('_', ' ')}។ សន្ទស្សន៍ RSI(14) គឺ ${rsiStr} និងកម្រិតผันผวน ATR(14) គឺ ${atrStr}។ តំបន់សំខាន់ៗ៖ Support ${supStr} | Resistance ${resStr}។`,
    },
    selectedStrategyAssessment: {
      en: `Strategy "${strategy.name}" evaluated ${sig.confirmations.length} passed confirmations and ${sig.failedConditions.length} unmet rules, resulting in ${sig.direction}.`,
      km: `យុទ្ធសាស្ត្រ "${strategy.name}" បានរកឃើញលក្ខខណ្ឌស្របចំនួន ${sig.confirmations.length} និងលក្ខខណ្ឌមិនទាន់បំពេញចំនួន ${sig.failedConditions.length} ដែលផ្តល់លទ្ធផលជា ${sig.direction}។`,
    },
    technicalConfirmations: sig.confirmations.map((c) => `${c.label} (${c.actualValue})`),
    entry: sig.entry,
    stopLoss: sig.stopLoss,
    tp1: sig.tp1,
    tp2: sig.tp2,
    tp3: sig.tp3,
    riskReward: sig.riskRewardTp2,
    confidenceCategory: sig.confidenceCategory,
    bullishScenario: {
      en: `Sustained acceptance above ${ s.ema21 ? `${s.ema21.toFixed(5)} (EMA 21)` : `${priceStr}` } opens upside continuation toward ${resStr} and higher ATR expansion targets.`,
      km: `ប្រសិនបើតម្លៃមាសឈរពីលើ ${ s.ema21 ? `${s.ema21.toFixed(5)} (EMA 21)` : `${priceStr}` } បានរឹងមាំ វាអាចបន្តឡើងទៅកាន់តំបន់ Resistance ${resStr}។`,
    },
    bearishScenario: {
      en: `Rejection below ${ s.ema21 ? `${s.ema21.toFixed(5)} (EMA 21)` : `${priceStr}` } exposes downside liquidity toward Support at ${supStr}.`,
      km: `ប្រសិនបើតម្លៃមាសធ្លាក់ចុះក្រោម ${ s.ema21 ? `${s.ema21.toFixed(5)} (EMA 21)` : `${priceStr}` } វាអាចចុះទៅសាកល្បងតំបន់ Support ${supStr}។`,
    },
    invalidationConditions: sig.invalidationConditions,
    riskExplanation: {
      en: `ATR(14) is ${atrStr}. Confidence category (${sig.confidenceCategory}) is a heuristic rule-confluence rating, not a guaranteed win rate. Maintain strict position sizing.`,
      km: `កម្រិត ATR(14) គឺ ${atrStr}។ កម្រិតទំនុកចិត្ត (${sig.confidenceCategory}) គឺជាការវាយតម្លៃតាមលក្ខខណ្ឌបច្ចេកទេសប៉ុណ្ណោះ សូមគ្រប់គ្រងហានិភ័យឱ្យបានត្រឹមត្រូវ។`,
    },
  };
}

/**
 * Validates and cross-checks an AI response against the deterministic price geometry rules.
 * If the AI proposes an Entry/SL/TP setup with invalid geometry, overrides or downgrades to NO_TRADE.
 */
export function validateAndCrossCheckAiResponse(
  rawResponse: unknown,
  input: GroqAnalysisInput
): {
  validated: GroqAIResponse;
  geometryValidated: boolean;
  validationNotes: string[];
} {
  const notes: string[] = [];

  if (input.isStale || input.candles.length < 30) {
    notes.push('Market data is stale or incomplete; forced NO_TRADE safety guard.');
    return {
      validated: buildDeterministicBilingualFallback(input, 'Stale data guard'),
      geometryValidated: false,
      validationNotes: notes,
    };
  }

  const parsed = GroqAIResponseSchema.safeParse(rawResponse);
  if (!parsed.success) {
    notes.push(`AI JSON schema validation failed: ${parsed.error.issues[0]?.message ?? 'Invalid schema'}`);
    return {
      validated: buildDeterministicBilingualFallback(input, 'Schema validation fallback'),
      geometryValidated: false,
      validationNotes: notes,
    };
  }

  const aiData = { ...parsed.data };

  if (aiData.direction === 'BUY' || aiData.direction === 'SELL') {
    const geom = validateSignalPriceGeometry({
      direction: aiData.direction,
      entry: aiData.entry,
      stopLoss: aiData.stopLoss,
      tp1: aiData.tp1,
      tp2: aiData.tp2,
      tp3: aiData.tp3,
      atr: input.indicators.summary.atr14,
      minRiskReward: 1.0,
    });

    // Also verify Entry is within a reasonable distance (3.5 ATR) of latest validated market close
    const lastClose = input.indicators.summary.lastClose;
    const atr = Math.max(1.5, input.indicators.summary.atr14 ?? 4.0);
    const entryDriftTooLarge =
      aiData.entry === null || Math.abs(aiData.entry - lastClose) > atr * 3.5;

    if (!geom.isValid || entryDriftTooLarge) {
      if (entryDriftTooLarge) {
        notes.push(
          `AI proposed Entry (${aiData.entry}) drifted more than 3.5x ATR from validated price (${lastClose.toFixed(5)}).`
        );
      }
      notes.push(...geom.errors);
      notes.push('Invalid AI price levels rejected; downgraded to NO_TRADE.');

      aiData.direction = 'NO_TRADE';
      aiData.entry = null;
      aiData.stopLoss = null;
      aiData.tp1 = null;
      aiData.tp2 = null;
      aiData.tp3 = null;
      aiData.riskReward = null;
      aiData.confidenceCategory = 'NO_SETUP';
      return {
        validated: aiData,
        geometryValidated: false,
        validationNotes: notes,
      };
    }

    aiData.riskReward = geom.rrTp2;
    notes.push('Entry, Stop Loss, TP1, TP2, TP3 geometry and R:R verified against market feed.');
    return {
      validated: aiData,
      geometryValidated: true,
      validationNotes: notes,
    };
  }

  // Direction is NO_TRADE — ensure levels are null
  aiData.entry = null;
  aiData.stopLoss = null;
  aiData.tp1 = null;
  aiData.tp2 = null;
  aiData.tp3 = null;
  aiData.riskReward = null;
  notes.push('AI returned NO_TRADE assessment.');
  return {
    validated: aiData,
    geometryValidated: true,
    validationNotes: notes,
  };
}

/**
 * Executes manual Groq AI analysis on a validated market snapshot.
 * Dynamically resolves encrypted API credentials and AI configuration from PostgreSQL.
 */
export async function runGroqMarketAnalysis(input: GroqAnalysisInput): Promise<AIAnalysisResult> {
  const env = getServerEnv();
  const resolvedCred = await resolveProviderCredential('GROQ');
  const aiConfig = await prisma.aIConfiguration.findUnique({ where: { id: 'default' } }).catch(() => null);

  let apiKey = (resolvedCred.apiKey ?? env.GROQ_API_KEY).trim();
  // All keys for the report provider; the first is `apiKey`. A rate-limited key hands over to the next.
  let apiKeys: string[] = resolvedCred.apiKeys?.length ? resolvedCred.apiKeys : apiKey ? [apiKey] : [];
  let model = aiConfig?.modelId ?? 'openai/gpt-oss-120b';
  let credEnabled = resolvedCred.enabled;
  // The report key in the vault is Groq's. If /admin pointed the report at another provider's URL
  // (seen in production: opencode.ai with the Groq key → HTTP 401 on every report), that key cannot
  // work there; skip the doomed call and let a panel member write the report instead.
  const cfgHost = (() => { try { return new URL(aiConfig?.baseUrl ?? DEFAULT_AI_BASE_URL).hostname; } catch { return ''; } })();
  if (credEnabled && apiKey.length >= 6 && cfgHost && !/(^|\.)groq\.com$/i.test(cfgHost)) {
    safeLog('warn', 'GroqService', `Report model ${model} is configured on ${cfgHost} but the stored key is the Groq key; using a panel model for the report. Fix in /admin → AI settings.`);
    credEnabled = false;
  }
  // One place for keys: the AI models card. Keys pasted on the card for the report's provider are added to the
  // report's own key list, so a rate-limited key hands over to the next one there too.
  if (cfgHost) {
    const { loadPanelMembers } = await import('./panel');
    const same = (await loadPanelMembers().catch(() => [])).find((m) => { try { return new URL(m.baseUrl).hostname === cfgHost; } catch { return false; } });
    if (same?.keys.length) {
      apiKeys = [...new Set([...(credEnabled && apiKey.length >= 6 ? apiKeys : []), ...same.keys])];
      if (!credEnabled || apiKey.length < 6 || apiKey.startsWith('your_')) { apiKey = apiKeys[0]!; credEnabled = true; }
    }
  }
  // No usable main key: the report is written by the panel models instead (every one of them is tried,
  // Gemini first — Groq's free tier caps input at ~7k tokens a minute and the report snapshot is about that
  // size, so a Groq-only fallback answered HTTP 413 "request too large" in production).
  let panelOnly = false;
  if (!credEnabled || apiKey.length < 6 || apiKey.startsWith('your_')) {
    const { loadPanelMembers } = await import('./panel');
    const members = await loadPanelMembers().catch(() => []);
    const first = members.find((m) => /generativelanguage\.googleapis\.com/.test(m.baseUrl)) ?? members[0];
    if (first) { apiKey = first.key; apiKeys = first.keys; model = first.modelId; credEnabled = true; panelOnly = true; }
  }
  const temperature = aiConfig?.temperature ?? 0.15;
  const maxTokens = aiConfig?.maxOutputTokens ?? 1400;
  const timeoutMs = aiConfig?.timeoutMs ?? 15000;
  const errorHandlingMode = aiConfig?.errorHandlingMode ?? 'DETERMINISTIC_FALLBACK';

  const nowMs = Date.now();
  const latestCandle = input.candles[input.candles.length - 1];
  const dataTimestamp = latestCandle ? latestCandle.time : Math.floor(nowMs / 1000);

  if (input.isStale || input.candles.length < 30) {
    const fallback = buildDeterministicBilingualFallback(input, 'Incomplete or stale candle data');
    return {
      ...fallback,
      id: `ai-${nowMs}`,
      symbol: input.symbol ?? 'XAU/USD',
      timeframe: input.timeframe,
      strategyId: input.strategy.id,
      strategyName: input.strategy.name,
      modelUsed: model,
      providerName: input.providerName,
      isDemoData: input.isDemoData,
      createdTimestamp: nowMs,
      dataTimestamp,
      geometryValidated: false,
      validationNotes: ['Actionable AI signal blocked because market data is stale or incomplete.'],
      usedLiveGroqApi: false,
    };
  }

  if (!credEnabled || !apiKey || apiKey.length < 6 || apiKey.startsWith('your_')) {
    if (errorHandlingMode === 'STRICT_ERROR') {
      throw new Error('Groq AI analysis is unconfigured or disabled and strict error mode is enabled.');
    }
    const fallback = buildDeterministicBilingualFallback(
      input,
      'Groq API key not configured or disabled; using deterministic bilingual analytical synthesis'
    );
    return {
      ...fallback,
      id: `ai-${nowMs}`,
      symbol: input.symbol ?? 'XAU/USD',
      timeframe: input.timeframe,
      strategyId: input.strategy.id,
      strategyName: input.strategy.name,
      modelUsed: `${model} (Local Deterministic Synthesis — API Key Unconfigured)`,
      providerName: input.providerName,
      isDemoData: input.isDemoData,
      createdTimestamp: nowMs,
      dataTimestamp,
      geometryValidated: true,
      validationNotes: [
        'Groq API key is not configured or disabled; synthesized bilingual report from deterministic engine.',
      ],
      usedLiveGroqApi: false,
    };
  }

  const snapshot = buildCompactMarketSnapshot(input);
  const systemPrompt = `You are Tos Trade AI, an institutional ${input.symbol ?? 'XAU/USD'} quantitative market analyst.
Analyze the provided validated market snapshot, technical indicators, and deterministic strategy evaluation.
CRITICAL RULES:
1. You are an analytical assistant, NOT the authoritative source of prices. Do not invent prices unrelated to latestPrice (${snapshot.latestPrice}).
2. Never force BUY or SELL if confirmations are weak; return "NO_TRADE" with null price levels when appropriate.
3. For BUY: stopLoss MUST be strictly below entry, and entry < tp1 < tp2 < tp3.
4. For SELL: stopLoss MUST be strictly above entry, and entry > tp1 > tp2 > tp3.
5. For NO_TRADE: entry, stopLoss, tp1, tp2, tp3, and riskReward MUST be null.
6. Provide bilingual explanations in both English ("en") and Khmer ("km" - ភាសាខ្មែរ).
7. Respond ONLY with a valid JSON object matching this exact structure:
{
  "direction": "BUY" | "SELL" | "NO_TRADE",
  "marketTrend": "STRONG_BULLISH" | "BULLISH" | "NEUTRAL" | "BEARISH" | "STRONG_BEARISH",
  "marketOverview": { "en": "...", "km": "..." },
  "selectedStrategyAssessment": { "en": "...", "km": "..." },
  "technicalConfirmations": ["..."],
  "entry": number | null,
  "stopLoss": number | null,
  "tp1": number | null,
  "tp2": number | null,
  "tp3": number | null,
  "riskReward": number | null,
  "confidenceCategory": "HIGH_CONFLUENCE" | "MODERATE_CONFLUENCE" | "LOW_CONFLUENCE_WATCH" | "NO_SETUP",
  "bullishScenario": { "en": "...", "km": "..." },
  "bearishScenario": { "en": "...", "km": "..." },
  "invalidationConditions": ["..."],
  "riskExplanation": { "en": "...", "km": "..." }
}`;

  const controller = new AbortController();
  // Overall budget for the report; each attempt has its own shorter limit so one slow model cannot use it all.
  const budget = input.budgetMs ?? Math.max(timeoutMs * 3, 45_000);
  const timeoutId = setTimeout(() => controller.abort(), budget);
  const attemptMs = Math.min(Math.max(timeoutMs, 20_000), Math.ceil(budget / 2));

  try {
    // Each target is a model with its key list; a 429 or a rejected key moves to the next key, any other failure to the next target.
    const targets: Array<{ scope: string; keys: string[]; model: string; url: string }> = panelOnly ? [] : [{ scope: 'report:main', keys: apiKeys, model, url: chatCompletionsUrl(aiConfig?.baseUrl) }];
    {
      // The separate report model is optional. If it is broken (retired model, bad key, too-small limit), the
      // panel models write the report: Gemini first (room for a long prompt), then the others in slot order.
      const { loadPanelMembers } = await import('./panel');
      const members = await loadPanelMembers().catch(() => []);
      const ordered = [...members].sort((a, b) => Number(/generativelanguage\.googleapis\.com/.test(b.baseUrl)) - Number(/generativelanguage\.googleapis\.com/.test(a.baseUrl)));
      for (const m of ordered) targets.push({ scope: `panel:${m.slot}`, keys: m.keys, model: m.modelId, url: chatCompletionsUrl(m.baseUrl) });
    }
    let response: Response | null = null;
    outer: for (const target of targets) {
      // Groq counts max_tokens against the per-minute limit (8k on the free tier), so its requests stay small.
      const onGroq = /(^|\.)groq\.com\//.test(target.url.replace(/^https?:\/\//, ''));
      const outputTokens = onGroq ? 2_500 : Math.max(maxTokens, 4096);
      const structured = target.model === 'openai/gpt-oss-120b'
        ? { reasoning_effort: onGroq ? 'low' : input.reasoningEffort ?? 'medium', response_format: { type: 'json_schema', json_schema: { name: 'goldvision_analysis', strict: true, schema: z.toJSONSchema(GroqAIResponseSchema) } } }
        : { response_format: { type: 'json_object' } };
      for (const key of keyOrder(target.scope, target.keys)) {
        const send = (format: Record<string, unknown>) => fetch(target.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
          body: JSON.stringify({
            model: target.model,
            temperature,
            max_tokens: outputTokens,
            ...format,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: JSON.stringify(snapshot) },
            ],
          }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(attemptMs)]),
          cache: 'no-store',
        });
        try {
          response = await send(structured);
        } catch (err) {
          if (controller.signal.aborted) throw err;
          safeLog('warn', 'GroqService', `Report model ${target.model} did not answer in ${Math.round(attemptMs / 1000)}s; trying the next one.`);
          break;
        }
        // Strict schema or response_format unsupported: step down instead of giving up.
        if (response.status === 400 && 'reasoning_effort' in structured) response = await send({ response_format: { type: 'json_object' } });
        if (response.status === 400) response = await send({});
        if (response.ok) { model = target.model; keyOk(target.scope, key); break outer; }
        const detail = await response.clone().text().catch(() => '');
        const pos = target.keys.length > 1 ? ` (key ${keyPosition(target.keys, key)} of ${target.keys.length})` : '';
        safeLog('warn', 'GroqService', `Report model ${target.model}${pos} answered HTTP ${response.status}: ${redactSecrets(detail).replace(/\s+/g, ' ').slice(0, 240)}`);
        // 429 and 413 are per-organisation limits: another key may belong to another organisation.
        if (response.status === 429 || response.status === 413) { keyRateLimited(target.scope, key, retryAfterSeconds(response.headers)); continue; }
        if (response.status === 401 || response.status === 403) { keyRejected(target.scope, key); continue; }
        break; // the model, not the key, is the problem: next target
      }
    }

    if (!response || !response.ok) {
      throw new Error(`AI provider returned HTTP ${response?.status ?? 0}`);
    }

    const completion = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawContent = completion.choices?.[0]?.message?.content;
    if (!rawContent) {
      throw new Error('Groq API returned empty message content.');
    }

    const proposed = GroqAIResponseSchema.parse(extractJsonObject(rawContent));
    const deterministic = input.technicalSignal;
    const actionable = !input.isStale && !input.isDemoData && proposed.direction === deterministic.direction && deterministic.direction !== 'NO_TRADE';
    const parsedJson = { ...proposed, direction: actionable ? deterministic.direction : 'NO_TRADE',
      entry: actionable ? deterministic.entry : null, stopLoss: actionable ? deterministic.stopLoss : null,
      tp1: actionable ? deterministic.tp1 : null, tp2: actionable ? deterministic.tp2 : null, tp3: actionable ? deterministic.tp3 : null,
      riskReward: actionable ? deterministic.riskRewardTp2 : null };
    const { validated, geometryValidated, validationNotes } = validateAndCrossCheckAiResponse(
      parsedJson,
      input
    );

    await recordProviderOutcome({ provider: 'GROQ', success: true });

    return {
      ...validated,
      id: `ai-${nowMs}`,
      symbol: input.symbol ?? 'XAU/USD',
      timeframe: input.timeframe,
      strategyId: input.strategy.id,
      strategyName: input.strategy.name,
      modelUsed: model,
      providerName: input.providerName,
      isDemoData: input.isDemoData,
      createdTimestamp: nowMs,
      dataTimestamp,
      geometryValidated,
      validationNotes,
      usedLiveGroqApi: true,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await recordProviderOutcome({ provider: 'GROQ', success: false, errorMessage: errMsg });

    if (errorHandlingMode === 'STRICT_ERROR') {
      throw new Error(`Groq AI request failed: ${errMsg}`);
    }

    safeLog('warn', 'GroqService', `Groq API call failed (${errMsg}), using validated fallback.`);
    const fallback = buildDeterministicBilingualFallback(input, errMsg);
    return {
      ...fallback,
      id: `ai-${nowMs}`,
      symbol: input.symbol ?? 'XAU/USD',
      timeframe: input.timeframe,
      strategyId: input.strategy.id,
      strategyName: input.strategy.name,
      modelUsed: `${model} (Fallback after API error)`,
      providerName: input.providerName,
      isDemoData: input.isDemoData,
      createdTimestamp: nowMs,
      dataTimestamp,
      geometryValidated: true,
      validationNotes: [`Groq API unreachable (${errMsg}); deterministic analysis displayed.`],
      usedLiveGroqApi: false,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
