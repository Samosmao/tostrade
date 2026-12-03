'use client';

import React from 'react';
import { AlertTriangle, Clock } from 'lucide-react';
import type { TechnicalSignal } from '@/types/signal';

const CONFIDENCE_LABEL: Record<TechnicalSignal['confidenceCategory'], string> = {
  HIGH_CONFLUENCE: 'High conviction',
  MODERATE_CONFLUENCE: 'Moderate',
  LOW_CONFLUENCE_WATCH: 'Watch only',
  NO_SETUP: 'No setup',
};

function Row({ label, value, tone }: { label: string; value: number | null; tone?: 'up' | 'down' }) {
  return (
    <div className="flex items-center justify-between py-2">
      <span className="text-sm text-mute">{label}</span>
      <span className={`gv-num font-mono text-sm ${tone === 'up' ? 'text-up' : tone === 'down' ? 'text-down' : 'text-ink'}`}>
        {value == null ? '—' : value.toFixed(2)}
      </span>
    </div>
  );
}

function ago(ms: number) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  return `${Math.round(s / 3600)}h ago`;
}

const OUTCOME: Record<string, { label: string; tone: string }> = {
  OPEN: { label: 'Running', tone: 'gv-chip-brand' },
  TP1: { label: 'TP1 hit', tone: 'gv-chip-up' },
  TP2: { label: 'TP2 hit', tone: 'gv-chip-up' },
  SL: { label: 'SL hit', tone: 'gv-chip-down' },
  EXPIRED: { label: 'Expired', tone: 'gv-chip-mute' },
};

export function SignalCard({ signal, outcome, finished }: { signal: TechnicalSignal | null; outcome?: { status: string; running: boolean }; finished?: string }) {
  if (!signal) {
    return (
      <div className="rounded-xl border border-dashed border-line px-4 py-8 text-center">
        <p className="text-sm text-ink">No active signal</p>
        <p className="mt-1 text-xs text-mute">{finished ? `Last signal closed · ${OUTCOME[finished]?.label ?? 'Closed'}` : 'New signals appear here automatically.'}</p>
      </div>
    );
  }
  const buy = signal.direction === 'BUY';
  const none = signal.direction === 'NO_TRADE';
  const expired = Date.now() > signal.expirationTimestamp;

  return (
    <div className={`rounded-xl border p-4 ${none ? 'border-line' : buy ? 'border-up/35 bg-up/[0.04]' : 'border-down/35 bg-down/[0.04]'}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={`gv-chip ${none ? 'gv-chip-mute' : buy ? 'gv-chip-up' : 'gv-chip-down'} text-xs`}>
            {none ? 'WAIT' : signal.direction}
          </span>
          <span className="text-xs text-mute">{signal.timeframe}</span>
          {outcome && OUTCOME[outcome.status] && <span className={`gv-chip ${OUTCOME[outcome.status].tone} text-xs`}>{OUTCOME[outcome.status].label}{outcome.status === 'TP1' && outcome.running ? ' · running' : ''}{!outcome.running && outcome.status === 'TP1' ? ' · closed' : ''}</span>}
        </div>
        <span className="flex items-center gap-1 text-xs text-mute"><Clock className="h-3 w-3" />{ago(signal.createdTimestamp)}</span>
      </div>

      {none ? (
        <p className="mt-3 text-sm leading-relaxed text-mute">{signal.reasonSummary || 'No setup right now.'}</p>
      ) : (
        <>
          <div className="mt-3 divide-y divide-line">
            <Row label="Entry" value={signal.entry} />
            <Row label="Stop loss" value={signal.stopLoss} tone="down" />
            <Row label="Take profit 1" value={signal.tp1} tone="up" />
            <Row label="Take profit 2" value={signal.tp2} tone="up" />
            <Row label="Take profit 3" value={signal.tp3} tone="up" />
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-lg bg-raised px-3 py-2">
              <p className="text-mute">Risk : reward</p>
              <p className="gv-num mt-0.5 font-mono text-sm text-ink">{signal.riskRewardTp2 ? `1 : ${signal.riskRewardTp2.toFixed(2)}` : '—'}</p>
            </div>
            <div className="rounded-lg bg-raised px-3 py-2">
              <p className="text-mute">{signal.source === 'AI_ASSISTED' ? 'AI confidence' : 'Quality'}</p>
              <p className="mt-0.5 text-sm text-ink">{CONFIDENCE_LABEL[signal.confidenceCategory]} <span className="gv-num text-mute">{Math.round(signal.confidenceHeuristicScore)}</span></p>
            </div>
          </div>
        </>
      )}

      <p className="mt-3 truncate text-xs text-mute" title={signal.strategyName}>{signal.strategyName} · {signal.providerName}</p>
      {expired && !none && !outcome && (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-warn"><AlertTriangle className="h-3.5 w-3.5" /> Expired</p>
      )}
    </div>
  );
}
