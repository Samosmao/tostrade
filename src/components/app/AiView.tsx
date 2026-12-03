'use client';

import React, { useState } from 'react';
import { ArrowDownRight, ArrowUpRight, BrainCircuit, Check, Loader2, ShieldAlert, Users, X } from 'lucide-react';
import type { PanelResult } from '@/lib/ai/panel';
import { useAppStore } from '@/lib/store/useAppStore';
import type { AIAnalysisResult } from '@/types/ai';
import type { TechnicalSignal } from '@/types/signal';
import type { Timeframe } from '@/types/market';
import { LEVEL_KEYS, shiftLevels, useBrokerOffset } from '@/lib/store/useBrokerOffset';

const FRAMES: Timeframe[] = ['M15', 'H1', 'H4', 'D1'];
const TREND: Record<AIAnalysisResult['marketTrend'], { label: string; tone: string }> = {
  STRONG_BULLISH: { label: 'Strong uptrend', tone: 'gv-chip-up' },
  BULLISH: { label: 'Uptrend', tone: 'gv-chip-up' },
  NEUTRAL: { label: 'Ranging', tone: 'gv-chip-mute' },
  BEARISH: { label: 'Downtrend', tone: 'gv-chip-down' },
  STRONG_BEARISH: { label: 'Strong downtrend', tone: 'gv-chip-down' },
};

function Level({ label, value, tone }: { label: string; value: number | null; tone?: string }) {
  return (
    <div className="rounded-lg bg-raised px-3 py-2.5">
      <p className="text-[11px] text-mute">{label}</p>
      <p className={`gv-num mt-0.5 font-mono text-sm ${tone ?? 'text-ink'}`}>{value == null ? '—' : value.toFixed(2)}</p>
    </div>
  );
}

export function AiView() {
  const { activeTimeframe, setActiveTimeframe, getActiveStrategy, latestAiAnalysis, setLatestAiAnalysis } = useAppStore();
  const [lang, setLang] = useState<'en' | 'km'>('en');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [panel, setPanel] = useState<PanelResult | null>(null);
  const [waitReason, setWaitReason] = useState<string | null>(null);
  const frame = FRAMES.includes(activeTimeframe) ? activeTimeframe : 'H1';
  const a = latestAiAnalysis;

  async function run() {
    setBusy(true);
    setError('');
    const strategy = getActiveStrategy();
    try {
      const res = await fetch('/api/ai/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: useAppStore.getState().activeSymbol,
          reasoningEffort: 'medium',
          timeframe: frame,
          strategyId: strategy.id,
          customStrategy: strategy.isBuiltIn ? undefined : strategy,
        }),
      });
      const body = (await res.json()) as { analysis?: AIAnalysisResult; technicalSignal?: TechnicalSignal; panel?: PanelResult | null; waitReason?: string | null; error?: string; message?: string };
      if (!res.ok || !body.analysis) {
        setError(body.message || body.error || 'Analysis failed. Try again.');
        return;
      }
      setPanel(body.panel ?? null);
      setWaitReason(body.waitReason ?? null);
      // Levels are in the price space of the feed that produced them; broker prices need no offset.
      const off = body.technicalSignal && body.technicalSignal.provider !== 'binance' ? 0 : useBrokerOffset.getState().offset;
      setLatestAiAnalysis(shiftLevels(body.analysis, off, LEVEL_KEYS));
      // The rule engine's draft stays on this page. The Terminal shows only signals the desk issued (the ones auto trade follows).
    } catch {
      setError('Cannot reach the server. Check your connection.');
    } finally {
      setBusy(false);
    }
  }

  const actionable = a && a.direction !== 'NO_TRADE';
  const buy = a?.direction === 'BUY';

  return (
    <section aria-label="AI analysis" className="mx-auto max-w-4xl space-y-4">
      <div className="gv-card flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h1 className="font-display text-lg font-semibold">AI Analysis</h1>
          <p className="text-xs text-mute">Reads trend, momentum and structure, then explains the setup in plain words.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Timeframe" className="flex rounded-lg border border-line bg-raised p-0.5">
            {FRAMES.map((tf) => (
              <button key={tf} type="button" onClick={() => setActiveTimeframe(tf)} aria-pressed={frame === tf}
                className={`rounded-md px-2.5 py-1 text-xs font-medium ${frame === tf ? 'bg-panel text-ink' : 'text-mute'}`}>{tf}</button>
            ))}
          </div>
          <div role="group" aria-label="Language" className="flex rounded-lg border border-line bg-raised p-0.5">
            {(['en', 'km'] as const).map((l) => (
              <button key={l} type="button" onClick={() => setLang(l)} aria-pressed={lang === l}
                className={`rounded-md px-2.5 py-1 text-xs font-medium ${lang === l ? 'bg-panel text-ink' : 'text-mute'}`}>{l === 'en' ? 'EN' : 'ខ្មែរ'}</button>
            ))}
          </div>
          <button type="button" onClick={() => void run()} disabled={busy} className="gv-btn gv-btn-primary h-9 text-[13px]">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <BrainCircuit className="h-4 w-4" />}
            {busy ? 'Analysing…' : 'Analyse'}
          </button>
        </div>
      </div>

      {error && <div role="alert" className="rounded-xl border border-down/40 bg-down/10 px-4 py-3 text-sm text-down">{error}</div>}

      {!a && !busy && (
        <div className="gv-card grid place-items-center px-6 py-16 text-center">
          <BrainCircuit className="h-8 w-8 text-brand" />
          <p className="mt-3 text-sm text-ink">No analysis yet</p>
          <p className="mt-1 max-w-sm text-xs text-mute">Pick a timeframe and tap Analyse. It takes a few seconds.</p>
        </div>
      )}

      {busy && !a && (
        <div className="gv-card space-y-3 p-6">
          {[80, 95, 60].map((w) => <div key={w} className="h-3 animate-pulse rounded bg-raised" style={{ width: `${w}%` }} />)}
        </div>
      )}

      {a && (
        <article className={`space-y-4 transition-opacity ${busy ? 'opacity-50' : ''}`}>
          <div className="gv-card p-5">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`gv-chip ${actionable ? (buy ? 'gv-chip-up' : 'gv-chip-down') : 'gv-chip-mute'} text-xs`}>
                {actionable ? a.direction : 'WAIT'}
              </span>
              <span className={`gv-chip ${TREND[a.marketTrend].tone}`}>{TREND[a.marketTrend].label}</span>
              <span className="text-xs text-mute">{a.timeframe} · {new Date(a.createdTimestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
            </div>
            <p className={`mt-4 text-[15px] leading-relaxed text-ink ${lang === 'km' ? 'leading-loose' : ''}`}>{a.marketOverview[lang]}</p>
            {actionable && (
              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
                <Level label="Entry" value={a.entry} />
                <Level label="Stop loss" value={a.stopLoss} tone="text-down" />
                <Level label="TP1" value={a.tp1} tone="text-up" />
                <Level label="TP2" value={a.tp2} tone="text-up" />
                <Level label="R : R" value={a.riskReward} />
              </div>
            )}
          </div>

          {waitReason && <p className="gv-notice">{waitReason}</p>}

          {panel && (
            <div className="gv-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-semibold"><Users className="h-4 w-4 text-brand" /> Model panel</h3>
                {panel.active
                  ? <span className={`gv-chip ${panel.confirmed ? 'gv-chip-up' : 'gv-chip-mute'}`}>{panel.confirmed ? `Confirmed ${panel.agreeing}/${panel.votes.length}` : `Not confirmed ${panel.agreeing}/${panel.votes.length}`}</span>
                  : <span className="gv-chip gv-chip-mute">Inactive</span>}
              </div>
              <p className="mt-2 text-sm text-mute">{panel.summary}</p>
              {panel.votes.length > 0 && (
                <ul className="mt-4 grid gap-3 md:grid-cols-3">
                  {panel.votes.map((v) => (
                    <li key={v.slot} className="rounded-xl border border-line bg-raised/60 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm text-ink" title={v.model}>{v.label}</span>
                        {v.status === 'VOTED'
                          ? <span className={`gv-chip ${v.vote === 'BUY' ? 'gv-chip-up' : v.vote === 'SELL' ? 'gv-chip-down' : 'gv-chip-mute'}`}>{v.vote}{v.confidence != null ? ` ${v.confidence}%` : ''}</span>
                          : <span className="gv-chip gv-chip-mute">No vote</span>}
                      </div>
                      <p className={`mt-2 text-xs leading-relaxed text-mute ${lang === 'km' ? 'leading-loose' : ''}`}>
                        {v.status === 'VOTED' ? (lang === 'km' && v.reason?.km ? v.reason.km : v.reason?.en) : v.error}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            <div className="gv-card p-5">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-up"><ArrowUpRight className="h-4 w-4" /> If price rises</h3>
              <p className="mt-2 text-sm leading-relaxed text-mute">{a.bullishScenario[lang]}</p>
            </div>
            <div className="gv-card p-5">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-down"><ArrowDownRight className="h-4 w-4" /> If price falls</h3>
              <p className="mt-2 text-sm leading-relaxed text-mute">{a.bearishScenario[lang]}</p>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="gv-card p-5">
              <h3 className="text-sm font-semibold">What supports it</h3>
              <ul className="mt-3 space-y-2">
                {a.technicalConfirmations.length === 0 && <li className="text-sm text-mute">Nothing strong yet.</li>}
                {a.technicalConfirmations.slice(0, 6).map((c) => (
                  <li key={c} className="flex gap-2 text-sm text-mute"><Check className="mt-0.5 h-4 w-4 shrink-0 text-up" />{c}</li>
                ))}
              </ul>
            </div>
            <div className="gv-card p-5">
              <h3 className="text-sm font-semibold">What would cancel it</h3>
              <ul className="mt-3 space-y-2">
                {a.invalidationConditions.slice(0, 6).map((c) => (
                  <li key={c} className="flex gap-2 text-sm text-mute"><X className="mt-0.5 h-4 w-4 shrink-0 text-down" />{c}</li>
                ))}
              </ul>
            </div>
          </div>

          <div className="gv-notice"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" /><span>{a.riskExplanation[lang]}</span></div>

          <p className="text-center text-[11px] text-mute">
            {a.usedLiveGroqApi ? `AI model: ${a.modelUsed}` : 'AI unavailable, showing rule-based analysis'} · {a.providerName} · Not financial advice
          </p>
        </article>
      )}
    </section>
  );
}
