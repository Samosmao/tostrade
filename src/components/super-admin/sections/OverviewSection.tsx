'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowRight, Cpu, Loader2, RefreshCw, UserCheck, Users, UserX } from 'lucide-react';
import { MarketsCard } from '../MarketsCard';
import { ExnessFeedCard } from '../ExnessFeedCard';
import { StrategiesCard } from '../StrategiesCard';
import { AutoTradeAccessCard } from '../AutoTradeAccessCard';
import { Pills, ago, exact } from '../ui';

interface OverviewData {
  metrics: {
    totalUsers: number;
    activeUsers: number;
    suspendedUsers: number;
    disabledUsers: number;
    superAdminCount: number;
    adminCount: number;
    standardUserCount: number;
    activeSessionsCount: number;
    aiRequestsTotal: number;
    aiRequests24h: number;
    aiErrorsTotal: number;
    marketApiRequestsTotal: number;
    marketApiErrorsTotal: number;
    totalApiErrors: number;
  };
  systemHealth: {
    databaseStatus: string;
    encryptionStatus: string;
    maintenanceMode: boolean;
    strictLiveOnlyMode: boolean;
    aiEnabled: boolean;
    activeAiModel: string;
  };
  recentAuditLogs: Array<{
    id: string;
    actorEmail: string | null;
    action: string;
    targetType: string | null;
    createdAt: string;
  }>;
}

type Tab = 'summary' | 'markets' | 'strategies' | 'autotrade' | 'feed';
const TAB_KEY = 'tostrade_admin_overview_tab_v1';
const TABS: Array<[Tab, string]> = [['summary', 'Summary'], ['markets', 'Markets'], ['strategies', 'Strategies'], ['autotrade', 'Auto trade'], ['feed', 'Price feed']];

function Stat({ label, value, hint, icon, tone = 'text-ink', testId }: { label: string; value: number; hint: string; icon: React.ReactNode; tone?: string; testId: string }) {
  return (
    <div className="gv-card p-4">
      <div className="flex items-center justify-between text-xs text-mute">
        <span>{label}</span>
        {icon}
      </div>
      <div data-testid={testId} className={`gv-num mt-2 text-2xl font-semibold ${tone}`}>{(value ?? 0).toLocaleString()}</div>
      <div className="mt-1 truncate text-[11px] text-mute">{hint}</div>
    </div>
  );
}

const readable = (action: string) => { const s = action.replace(/_/g, ' ').toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); };

/** Overview: the numbers on one screen, and each control on its own tab so nothing needs a long scroll. */
export function OverviewSection() {
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('summary');

  useEffect(() => {
    try { const saved = sessionStorage.getItem(TAB_KEY) as Tab | null; if (saved && TABS.some(([id]) => id === saved)) setTab(saved); } catch { /* storage unavailable */ }
  }, []);
  const pick = (next: Tab) => { setTab(next); try { sessionStorage.setItem(TAB_KEY, next); } catch { /* storage unavailable */ } };

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/super-admin/overview', { cache: 'no-store' });
      const json = (await res.json().catch(() => null)) as (OverviewData & { error?: string }) | null;
      if (!res.ok || !json?.metrics || !json.systemHealth) setError(json?.error ?? `Could not load the overview (HTTP ${res.status}).`);
      else setData(json);
    } catch {
      setError('Could not reach the server. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void loadOverview(); }, [loadOverview]);

  return (
    <div className="space-y-5" data-testid="super-admin-overview-section">
      <Pills label="Overview sections" value={tab} onChange={pick} options={TABS} />

      {tab === 'markets' && <MarketsCard />}
      {tab === 'strategies' && <StrategiesCard />}
      {tab === 'autotrade' && <AutoTradeAccessCard />}
      {tab === 'feed' && <ExnessFeedCard />}

      {tab === 'summary' && !data && (loading ? (
        <p className="flex items-center gap-2 text-sm text-mute"><Loader2 className="h-4 w-4 animate-spin" /> Loading overview</p>
      ) : (
        <div className="gv-card flex flex-wrap items-center justify-between gap-3 p-5">
          <p role="alert" className="text-sm text-down">{error ?? 'Overview unavailable.'}</p>
          <button type="button" onClick={() => void loadOverview()} className="gv-btn gv-btn-ghost h-9 px-3 text-[13px]"><RefreshCw className="h-3.5 w-3.5" /> Try again</button>
        </div>
      ))}

      {tab === 'summary' && data && (() => {
        const { metrics: m, systemHealth: h } = data;
        const recent = (data.recentAuditLogs ?? []).slice(0, 6);
        const dbOk = /ok|healthy|connected|up/i.test(h.databaseStatus);
        return (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`gv-chip ${dbOk ? 'gv-chip-up' : 'gv-chip-down'}`}>Database {dbOk ? 'healthy' : h.databaseStatus}</span>
                <span className={`gv-chip ${h.aiEnabled ? 'gv-chip-up' : 'gv-chip-mute'}`}>AI {h.aiEnabled ? 'on' : 'off'}</span>
                {h.maintenanceMode && <span className="gv-chip gv-chip-down">Maintenance mode</span>}
              </div>
              <button type="button" onClick={() => void loadOverview()} disabled={loading} className="gv-btn gv-btn-ghost h-9 px-3 text-[13px]">
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
              </button>
            </div>
            {error && <p role="alert" className="text-sm text-down">{error}</p>}

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat testId="metric-total-users" label="Members" value={m.totalUsers} icon={<Users className="h-4 w-4" />}
                hint={`${m.superAdminCount} owner · ${m.adminCount} admin · ${m.standardUserCount} member`} />
              <Stat testId="metric-active-users" label="Active" value={m.activeUsers} tone="text-up" icon={<UserCheck className="h-4 w-4" />}
                hint={`${m.activeSessionsCount} signed in now`} />
              <Stat testId="metric-ai-requests" label="AI requests" value={m.aiRequestsTotal} icon={<Cpu className="h-4 w-4" />}
                hint={`${m.aiRequests24h} in the last 24h`} />
              <Stat testId="metric-api-errors" label="API errors" value={m.totalApiErrors} tone={m.totalApiErrors ? 'text-warn' : 'text-ink'} icon={<AlertTriangle className="h-4 w-4" />}
                hint={`Market ${m.marketApiErrorsTotal} · AI ${m.aiErrorsTotal}`} />
            </div>
            {m.suspendedUsers + m.disabledUsers > 0 && (
              <p data-testid="metric-suspended-users" className="flex items-center gap-2 text-xs text-mute">
                <UserX className="h-3.5 w-3.5" /> {m.suspendedUsers} suspended · {m.disabledUsers} disabled
              </p>
            )}

            <div className="gv-card overflow-hidden">
              <div className="flex items-center justify-between border-b border-line px-4 py-3.5 sm:px-5">
                <h3 className="font-display text-sm font-semibold">Recent activity</h3>
                <Link href="/admin/audit-logs" className="inline-flex items-center gap-1 text-xs text-brand hover:underline">View all <ArrowRight className="h-3 w-3" /></Link>
              </div>
              <div className="divide-y divide-line">
                {recent.length === 0 && <p className="px-5 py-4 text-sm text-mute">No activity yet.</p>}
                {recent.map((log) => (
                  <div key={log.id} className="flex items-center justify-between gap-4 px-4 py-3 sm:px-5">
                    <div className="min-w-0">
                      <div className="truncate text-sm text-ink">{readable(log.action)}</div>
                      <div className="truncate text-xs text-mute">{log.actorEmail ?? 'System'}{log.targetType ? ` · ${log.targetType.toLowerCase()}` : ''}</div>
                    </div>
                    <span className="shrink-0 text-xs text-mute" title={exact(log.createdAt)}>{ago(log.createdAt)}</span>
                  </div>
                ))}
              </div>
            </div>
          </>
        );
      })()}
    </div>
  );
}
