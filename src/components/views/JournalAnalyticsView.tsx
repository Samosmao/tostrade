'use client';

import React, { useEffect, useState } from 'react';
import { BookOpen } from 'lucide-react';

export function JournalAnalyticsView() {
  const [entries, setEntries] = useState<Array<Record<string, unknown>>>([]);
  const [perf, setPerf] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    void (async () => {
      const [j, a] = await Promise.all([fetch('/api/journal'), fetch('/api/analytics/performance')]);
      if (j.ok) setEntries(((await j.json()).entries ?? []) as Array<Record<string, unknown>>);
      if (a.ok) setPerf((await a.json()) as Record<string, unknown>);
    })();
  }, []);

  return (
    <div className="space-y-4 p-4 text-slate-100">
      <div className="flex items-center gap-2.5 rounded-xl border border-slate-800 bg-slate-900 p-4">
        <BookOpen className="h-5 w-5 text-amber-400" />
        <div>
          <h1 className="text-base font-semibold text-white">Trading Journal & Performance Analytics</h1>
          <p className="text-xs text-slate-400">Auto-populated from MT5 Demo broker fills</p>
        </div>
      </div>

      {perf && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <div className="rounded-xl border border-slate-800 bg-slate-900 p-3 text-xs">
            <div className="text-slate-400">Closed Trades</div>
            <div className="mt-1 text-lg font-bold text-white">{String(perf.totalTrades ?? 0)}</div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900 p-3 text-xs">
            <div className="text-slate-400">Win Rate</div>
            <div className="mt-1 text-lg font-bold text-emerald-400">{String(perf.winRate ?? 0)}%</div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900 p-3 text-xs">
            <div className="text-slate-400">Profit Factor</div>
            <div className="mt-1 text-lg font-bold text-amber-400">{String(perf.profitFactor ?? 0)}</div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900 p-3 text-xs">
            <div className="text-slate-400">Net PnL (USD)</div>
            <div className="mt-1 text-lg font-bold text-white">${String(perf.netPnlUsd ?? 0)}</div>
          </div>
        </div>
      )}

      <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <h2 className="mb-2 text-sm font-semibold text-white">Journal Entries ({entries.length})</h2>
        {entries.length === 0 ? (
          <p className="text-xs text-slate-400">Journal entries will appear automatically when MT5 Demo trades close.</p>
        ) : (
          <div className="space-y-2 text-xs">
            {entries.map((e) => (
              <div key={String(e.id)} className="rounded bg-slate-950/60 p-2.5">
                <div className="font-semibold text-amber-300">{String(e.setupTag ?? 'MT5_DEMO')}</div>
                <div className="text-slate-400">{String(e.notes ?? 'No notes added.')}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
