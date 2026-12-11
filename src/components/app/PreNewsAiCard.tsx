'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, BrainCircuit, Clock, Loader2, RefreshCw, Sparkles, TrendingDown, TrendingUp } from 'lucide-react';
import { cambodiaTime } from '@/lib/news/newsService';
import type { PreNewsResearchResult, PreNewsTarget } from '@/lib/news/newsAiResearch';
import type { DeskSymbol } from '@/lib/market/symbols';
import { useAppStore } from '@/lib/store/useAppStore';

interface PreNewsApiResponse {
  symbol: DeskSymbol;
  target: PreNewsTarget | null;
  research: PreNewsResearchResult | null;
  now: number;
}

const DIR_STYLE = {
  BUY: 'border-up/40 bg-up/15 text-up',
  SELL: 'border-down/40 bg-down/15 text-down',
  WAIT: 'border-warn/40 bg-warn/15 text-warn',
} as const;

export function PreNewsAiCard() {
  const [symbol, setSymbol] = useState<DeskSymbol>('XAU/USD');
  const khmer = useAppStore((s) => s.language) === 'km';
  const qc = useQueryClient();
  const autoFiredRef = useRef<string | null>(null);

  const { data, isLoading } = useQuery<PreNewsApiResponse>({
    queryKey: ['news-ai-research', symbol],
    queryFn: async () => {
      const res = await fetch(`/api/news/ai-research?symbol=${encodeURIComponent(symbol)}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as PreNewsApiResponse;
    },
    refetchInterval: 30_000,
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  });

  const runMutation = useMutation({
    mutationFn: async (opts: { force?: boolean; eventId?: string }) => {
      const res = await fetch('/api/news/ai-research', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol, eventId: opts.eventId, force: opts.force ?? true }),
      });
      const json = (await res.json()) as { research?: PreNewsResearchResult; error?: string };
      if (!res.ok || !json.research) throw new Error(json.error || `HTTP ${res.status}`);
      return json.research;
    },
    onSuccess: (research) => {
      qc.setQueryData<PreNewsApiResponse>(['news-ai-research', symbol], (prev) => ({
        symbol,
        target: prev?.target ?? null,
        research,
        now: Math.floor(Date.now() / 1000),
      }));
    },
  });

  const targetEventId = data?.target?.event.id ?? null;
  const inTenMin = Boolean(data?.target?.inTenMinWindow);
  const inPostNews = Boolean(data?.target?.inPostNewsWindow);
  const desiredPhase = inPostNews ? 'POST_NEWS' : 'PRE_NEWS';
  const hasResearchForEvent = Boolean(
    data?.research &&
    (!targetEventId || data.research.event?.id === targetEventId) &&
    data.research.phase === desiredPhase,
  );

  useEffect(() => {
    if ((!inTenMin && !inPostNews) || !targetEventId || hasResearchForEvent || runMutation.isPending) return;
    const key = `${symbol}:${targetEventId}:${desiredPhase}`;
    if (autoFiredRef.current === key) return;
    autoFiredRef.current = key;
    runMutation.mutate({ eventId: targetEventId, force: false });
  }, [inTenMin, inPostNews, desiredPhase, targetEventId, hasResearchForEvent, symbol, runMutation]);

  const research = data?.research ?? null;
  const target = data?.target ?? null;

  return (
    <div className="gv-card overflow-hidden border-brand/30">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-raised/60 px-4 py-3">
        <div className="flex items-center gap-2">
          <BrainCircuit className="h-4 w-4 text-brand" />
          <h2 className="font-display text-sm font-semibold">AI News Research &amp; Confirmation (T-3m / T+3m)</h2>
          <span className="rounded bg-panel px-1.5 py-0.5 text-[10px] font-medium text-mute border border-line">Forex Factory</span>
          {inTenMin && (
            <span className="inline-flex items-center gap-1 rounded-full border border-down/40 bg-down/15 px-2 py-0.5 text-[10px] font-semibold text-down">
              <Sparkles className="h-3 w-3" /> T-3m Pre-News Active
            </span>
          )}
          {inPostNews && (
            <span className="inline-flex items-center gap-1 rounded-full border border-up/40 bg-up/15 px-2 py-0.5 text-[10px] font-semibold text-up">
              <Sparkles className="h-3 w-3" /> T+3m Post-Spike Confirm
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <div role="group" aria-label="Symbol" className="flex rounded-lg border border-line bg-panel p-0.5">
            {(['XAU/USD', 'BTC/USD'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSymbol(s)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium ${symbol === s ? 'bg-raised text-ink' : 'text-mute'}`}
              >
                {s === 'XAU/USD' ? 'XAUUSD' : 'BTCUSD'}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={runMutation.isPending}
            onClick={() => runMutation.mutate({ eventId: target?.event.id, force: true })}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-ink hover:opacity-90 disabled:opacity-60"
          >
            {runMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            {runMutation.isPending ? 'Researching...' : 'AI Research Now'}
          </button>
        </div>
      </div>

      <div className="space-y-3 p-4">
        {target ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-raised/40 px-3 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Clock className="h-3.5 w-3.5 text-brand" />
              <span className="font-medium text-ink">{target.event.title}</span>
              <span className="rounded bg-panel px-1.5 py-0.5 font-mono text-[11px] text-mute">
                {cambodiaTime(target.event.time)} UTC+7
              </span>
              {target.event.forecast && <span className="text-mute">Fcst {target.event.forecast}</span>}
              {target.event.previous && <span className="text-mute">Prev {target.event.previous}</span>}
            </div>
            <span className={`font-mono font-semibold ${inTenMin ? 'text-down' : 'text-brand'}`}>
              {target.minutesUntil > 0
                ? `in ${target.minutesUntil}m Â· Auto AI at T-3m`
                : target.minutesUntil === 0
                  ? 'Releasing now'
                  : `${Math.abs(target.minutesUntil)}m ago`}
            </span>
          </div>
        ) : (
          !isLoading && (
            <p className="text-xs text-mute">No upcoming High/Medium USD release in the calendar right now. You can still run AI Macro Research anytime.</p>
          )
        )}

        {runMutation.error && (
          <p role="alert" className="rounded-lg border border-down/30 bg-down/10 px-3 py-2 text-xs text-down">
            {runMutation.error instanceof Error ? runMutation.error.message : 'AI Research failed.'}
          </p>
        )}

        {!research && !runMutation.isPending && (
          <p className="text-xs text-mute">
            AI will automatically research headlines, forecast vs previous, and {symbol} structure <strong>3 minutes before</strong> the release â€” or click <strong>AI Research Now</strong> to generate it immediately.
          </p>
        )}

        {research && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 font-mono text-xs font-bold ${DIR_STYLE[research.direction]}`}>
                  {research.direction === 'BUY' && <TrendingUp className="h-3.5 w-3.5" />}
                  {research.direction === 'SELL' && <TrendingDown className="h-3.5 w-3.5" />}
                  {research.direction}
                </span>
                <span className="font-mono text-xs font-semibold text-ink">{research.confidence}% confidence</span>
                <span className="text-xs text-mute">Â· {research.biasLabel}</span>
              </div>
              <span className="text-[11px] text-mute">
                {research.provider} Â· {cambodiaTime(research.generatedAt)}
              </span>
            </div>

            {research.phase === 'POST_NEWS' && research.postNewsReaction && (
              <div className="rounded-lg border border-brand/35 bg-brand/10 px-3 py-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-brand">
                    Stage 2 · T+3m Post-News Confirmation ({research.postNewsReaction.verdict.replace(/_/g, ' ')})
                  </span>
                  <span className="gv-num font-mono text-[11px] text-ink">
                    Pre {research.postNewsReaction.preNewsPrice.toFixed(2)} · Spike H {research.postNewsReaction.spikeHigh.toFixed(2)} / L {research.postNewsReaction.spikeLow.toFixed(2)} · Now {research.postNewsReaction.currentPrice.toFixed(2)}
                  </span>
                </div>
              </div>
            )}

            {research.entry != null && research.stopLoss != null && research.tp1 != null && research.tp2 != null && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-lg border border-line bg-raised/40 px-3 py-2">
                  <p className="text-[10px] uppercase text-mute">Entry</p>
                  <p className="gv-num font-mono text-sm font-semibold text-ink">{research.entry.toFixed(2)}</p>
                </div>
                <div className="rounded-lg border border-down/30 bg-down/5 px-3 py-2">
                  <p className="text-[10px] uppercase text-down">Stop Loss</p>
                  <p className="gv-num font-mono text-sm font-semibold text-down">{research.stopLoss.toFixed(2)}</p>
                </div>
                <div className="rounded-lg border border-up/30 bg-up/5 px-3 py-2">
                  <p className="text-[10px] uppercase text-up">TP1 (1.5R BE)</p>
                  <p className="gv-num font-mono text-sm font-semibold text-up">{research.tp1.toFixed(2)}</p>
                </div>
                <div className="rounded-lg border border-up/30 bg-up/5 px-3 py-2">
                  <p className="text-[10px] uppercase text-up">TP2 (3.0R)</p>
                  <p className="gv-num font-mono text-sm font-semibold text-up">{research.tp2.toFixed(2)}</p>
                </div>
              </div>
            )}

            <div className="rounded-lg border border-line bg-raised/30 p-3 text-xs leading-relaxed text-ink">
              <p>{khmer ? research.summaryKm : research.summaryEn}</p>
              {khmer && research.summaryKm !== research.summaryEn && (
                <p className="mt-1.5 text-[11px] text-mute">{research.summaryEn}</p>
              )}
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <div className="rounded-lg border border-up/25 bg-up/5 p-2.5 text-xs">
                <p className="mb-1 font-semibold text-up">Bullish Scenario (Up)</p>
                <p className="text-ink/90">{research.bullishScenario}</p>
              </div>
              <div className="rounded-lg border border-down/25 bg-down/5 p-2.5 text-xs">
                <p className="mb-1 font-semibold text-down">Bearish Scenario (Down)</p>
                <p className="text-ink/90">{research.bearishScenario}</p>
              </div>
            </div>

            {research.bracket && (
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="rounded-lg border border-up/30 bg-raised/40 p-2.5 text-xs">
                  <p className="mb-1 flex items-center justify-between font-semibold text-up">
                    <span>Bracket BUY Breakout</span>
                    <span className="gv-num font-mono">&gt; {research.bracket.buyAbove.toFixed(2)}</span>
                  </p>
                  <p className="gv-num font-mono text-[11px] text-mute">
                    SL {research.bracket.buySl.toFixed(2)} Â· TP1 {research.bracket.buyTp1.toFixed(2)} Â· TP2 {research.bracket.buyTp2.toFixed(2)}
                  </p>
                </div>
                <div className="rounded-lg border border-down/30 bg-raised/40 p-2.5 text-xs">
                  <p className="mb-1 flex items-center justify-between font-semibold text-down">
                    <span>Bracket SELL Breakout</span>
                    <span className="gv-num font-mono">&lt; {research.bracket.sellBelow.toFixed(2)}</span>
                  </p>
                  <p className="gv-num font-mono text-[11px] text-mute">
                    SL {research.bracket.sellSl.toFixed(2)} Â· TP1 {research.bracket.sellTp1.toFixed(2)} Â· TP2 {research.bracket.sellTp2.toFixed(2)}
                  </p>
                </div>
              </div>
            )}

            {research.keyDrivers.length > 0 && (
              <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-mute">
                {research.keyDrivers.map((d, i) => (
                  <li key={i}>{d}</li>
                ))}
              </ul>
            )}

            <p className="flex items-start gap-1.5 text-[11px] text-warn">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{research.riskNote} (Research signal only â€” AutoTrade stays paused Â±15m during news for account protection.)</span>
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
