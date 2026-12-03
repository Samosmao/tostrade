'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Activity, AlertOctagon, CheckCircle2, Play, ShieldCheck, XCircle } from 'lucide-react';
import { useAppStore } from '@/lib/store/useAppStore';

interface OrderItem {
  id: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  requestedLots: number;
  entryPrice: number | null;
  stopLoss: number;
  takeProfit: number;
  approvalStatus: string;
}

interface AccountItem {
  id: string;
  accountNumber: string;
  serverName: string;
  balance: number;
  equity: number;
  freeMargin: number;
  activeBridgeHostId: string | null;
  bridgeHosts: Array<{ id: string; name: string; hostType: string; lastSeenAt: string | null }>;
}

interface PerfSummary {
  totalTrades: number;
  winRate: number;
  profitFactor: number;
  netPnlUsd: number;
}

export function CommandCenterRibbon() {
  const activeTimeframe = useAppStore((s) => s.activeTimeframe);
  const [accounts, setAccounts] = useState<AccountItem[]>([]);
  const [statusMsg, setStatusMsg] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/accounts');
      if (res.ok) setAccounts(((await res.json()).accounts ?? []) as AccountItem[]);
    } catch { /* ignore */ }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function handleKillSwitch() {
    setLoading(true);
    try {
      const res = await fetch('/api/emergency-stop', { method: 'POST' });
      const data = await res.json();
      setStatusMsg(res.ok ? `KILL SWITCH: ${data.botsKilled} bots stopped, ${data.ordersCancelled} orders cancelled` : 'Kill switch error');
    } finally {
      setLoading(false);
    }
  }

  const acc = accounts[0];
  const activeHost = acc?.bridgeHosts?.find((h) => h.id === acc.activeBridgeHostId);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#0f1623] px-3.5 py-2 text-xs text-slate-200">
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-emerald-400" />
          <span className="font-semibold tracking-wider text-amber-400">XAUUSD</span>
          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
            MT5 DEMO ONLY
          </span>
        </div>

        <div className="hidden sm:flex items-center gap-4 text-[11px] text-slate-400 gv-tabular">
          <span>
            Account: <strong className="text-slate-100">{acc ? `#${acc.accountNumber}` : 'Unpaired'}</strong>
          </span>
          <span>
            Equity: <strong className="text-slate-100">${acc ? acc.equity.toFixed(2) : 'â€”'}</strong>
          </span>
          <span>
            Free Margin: <strong className="text-slate-100">${acc ? acc.freeMargin.toFixed(2) : 'â€”'}</strong>
          </span>
          <span className="inline-flex items-center gap-1">
            <Activity className="h-3 w-3 text-amber-400" />
            Bridge:{' '}
            <strong className="text-slate-100">
              {activeHost ? `${activeHost.name} (${activeHost.hostType === 'WINDOWS_VPS' ? 'VPS' : 'PC'})` : 'Standby'}
            </strong>
          </span>
          <span>
            TF: <strong className="text-amber-300">{activeTimeframe}</strong>
          </span>
        </div>
      </div>

      <div className="flex items-center gap-2">
        {statusMsg && <span className="text-[11px] text-amber-300">{statusMsg}</span>}
        <span className="hidden md:inline-flex items-center gap-1 text-[11px] text-emerald-400">
          <ShieldCheck className="h-3.5 w-3.5" /> Risk Guard
        </span>
        <button
          type="button"
          disabled={loading}
          onClick={() => void handleKillSwitch()}
          className="inline-flex items-center gap-1.5 rounded bg-rose-600/90 px-2.5 py-1 text-[11px] font-semibold tracking-wide text-white hover:bg-rose-500 disabled:opacity-50"
        >
          <AlertOctagon className="h-3.5 w-3.5" /> KILL SWITCH
        </button>
      </div>
    </div>
  );
}

export function ExecutionSideDock() {
  const activeTimeframe = useAppStore((s) => s.activeTimeframe);
  const latestSignal = useAppStore((s) => s.latestSignal);
  const [orders, setOrders] = useState<OrderItem[]>([]);
  const [perf, setPerf] = useState<PerfSummary | null>(null);
  const [backtestSummary, setBacktestSummary] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [oRes, pRes] = await Promise.all([fetch('/api/orders'), fetch('/api/analytics/performance')]);
      if (oRes.ok) setOrders(((await oRes.json()).orders ?? []) as OrderItem[]);
      if (pRes.ok) setPerf((await pRes.json()) as PerfSummary);
    } catch { /* ignore */ }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function act(orderId: string, action: 'approve' | 'reject') {
    setBusy(true);
    try {
      await fetch(`/api/orders/${orderId}/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Desk action' }),
      });
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function runBacktest() {
    setBusy(true);
    setBacktestSummary('Simulating...');
    try {
      const res = await fetch('/api/backtest/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeframe: activeTimeframe, limit: 250 }),
      });
      const d = await res.json();
      if (res.ok && d.summary) {
        const s = d.summary;
        setBacktestSummary(`${s.totalTrades} trades Â· WR ${s.winRate}% Â· PF ${s.profitFactor} Â· DD ${s.maxDrawdownPct}%`);
      } else {
        setBacktestSummary(d.error ?? 'Unavailable');
      }
    } finally {
      setBusy(false);
    }
  }

  const pending = orders.filter((o) => o.approvalStatus === 'PENDING_APPROVAL');

  return (
    <aside className="flex flex-col gap-2.5 text-xs text-slate-200">
      <div className="rounded-lg border border-slate-800 bg-[#0f1623] p-3">
        <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            TradeFrame Decision
          </span>
          <span
            className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
              latestSignal?.direction === 'BUY'
                ? 'bg-emerald-500/20 text-emerald-300'
                : latestSignal?.direction === 'SELL'
                  ? 'bg-rose-500/20 text-rose-300'
                  : 'bg-slate-800 text-slate-300'
            }`}
          >
            {latestSignal?.direction ?? 'WAIT'}
          </span>
        </div>
        <div className="mt-2 space-y-1 text-[11px] gv-tabular">
          <div className="flex justify-between">
            <span className="text-slate-400">Entry</span>
            <span>{latestSignal?.entry?.toFixed(2) ?? 'â€”'}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">Stop Loss</span>
            <span className="text-rose-400">{latestSignal?.stopLoss?.toFixed(2) ?? 'â€”'}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">Take Profit</span>
            <span className="text-emerald-400">{latestSignal?.tp2?.toFixed(2) ?? 'â€”'}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">Edge / R:R</span>
            <span className="text-amber-300">
              {latestSignal ? `${latestSignal.confidenceHeuristicScore}/100 Â· ${latestSignal.riskRewardTp2 ?? 'â€”'}R` : 'â€”'}
            </span>
          </div>
        </div>
      </div>

      <div className="rounded-lg border border-slate-800 bg-[#0f1623] p-3">
        <div className="border-b border-slate-800/80 pb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Approval Queue ({pending.length})
        </div>
        <div className="mt-2 space-y-1.5">
          {pending.length === 0 ? (
            <p className="text-[11px] text-slate-500">No pending manual orders.</p>
          ) : (
            pending.slice(0, 4).map((o) => (
              <div key={o.id} className="flex items-center justify-between rounded border border-slate-800 bg-[#090d16] px-2 py-1.5 text-[11px]">
                <span>{o.side} {o.requestedLots} XAUUSD</span>
                <div className="flex gap-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void act(o.id, 'approve')}
                    className="rounded bg-emerald-600 p-1 text-white hover:bg-emerald-500"
                    aria-label={`Approve ${o.id}`}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void act(o.id, 'reject')}
                    className="rounded bg-rose-600 p-1 text-white hover:bg-rose-500"
                    aria-label={`Reject ${o.id}`}
                  >
                    <XCircle className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="rounded-lg border border-slate-800 bg-[#0f1623] p-3">
        <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            MT5 Demo Metrics
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={() => void runBacktest()}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[10px] text-amber-300 hover:bg-slate-700"
          >
            <Play className="h-2.5 w-2.5" /> Sim {activeTimeframe}
          </button>
        </div>
        <div className="mt-2 grid grid-cols-2 gap-1.5 text-[11px] gv-tabular">
          <div className="text-slate-400">Trades: <strong className="text-slate-100">{perf?.totalTrades ?? 0}</strong></div>
          <div className="text-slate-400">Win: <strong className="text-emerald-400">{perf?.winRate ?? 0}%</strong></div>
          <div className="text-slate-400">PF: <strong className="text-amber-300">{perf?.profitFactor ?? 0}</strong></div>
          <div className="text-slate-400">PnL: <strong className={(perf?.netPnlUsd ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'}>${perf?.netPnlUsd ?? 0}</strong></div>
        </div>
        {backtestSummary && (
          <div className="mt-2 rounded bg-[#090d16] px-2 py-1 font-mono text-[10px] text-sky-300">
            {backtestSummary}
          </div>
        )}
      </div>
    </aside>
  );
}
