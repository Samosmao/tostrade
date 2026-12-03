'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, Loader2, RefreshCw, Search } from 'lucide-react';
import { Pills, ROLE_NAME, ago, exact, useDebounced } from '../ui';

interface AuditLogEntry {
  id: string;
  actorId: string | null;
  actorEmail: string | null;
  actorRole: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  ipAddress: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

type Kind = 'all' | 'signin' | 'members' | 'settings' | 'problems';

/** USER_LOGIN_SUCCESS -> "User login success". */
const readable = (action: string) => { const s = action.replace(/_/g, ' ').toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); };
const isProblem = (action: string) => /FAIL|DENIED|LOCK|REJECT|BLOCK|INVALID|ERROR/.test(action);
const isGood = (action: string) => /SUCCESS|CREATED|ENABLED|ACTIVAT/.test(action);

export function auditKind(action: string): Exclude<Kind, 'all'> | 'other' {
  if (isProblem(action)) return 'problems';
  if (/LOGIN|LOGOUT|SESSION|MFA|TOTP/.test(action)) return 'signin';
  if (/USER|ROLE|PASSWORD|MEMBER/.test(action)) return 'members';
  return 'settings';
}

const dayLabel = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
};

/** Audit log: who changed what, newest first, grouped by day. Tap a line for the details. */
export function AuditLogsSection() {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<Kind>('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const query = useDebounced(search);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set('search', query.trim());
      params.set('limit', '150');
      const res = await fetch(`/api/super-admin/audit-logs?${params.toString()}`, { cache: 'no-store' });
      const json = (await res.json().catch(() => null)) as { logs?: AuditLogEntry[] } | null;
      if (res.ok && json?.logs) { setLogs(json.logs); setFailed(false); } else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [query]);
  useEffect(() => { void loadLogs(); }, [loadLogs]);

  const groups = useMemo(() => {
    const shown = kind === 'all' ? logs : logs.filter((l) => auditKind(l.action) === kind);
    const out: Array<{ day: string; items: AuditLogEntry[] }> = [];
    for (const log of shown) {
      const day = dayLabel(log.createdAt);
      const last = out[out.length - 1];
      if (last && last.day === day) last.items.push(log); else out.push({ day, items: [log] });
    }
    return { out, count: shown.length };
  }, [logs, kind]);

  return (
    <div className="space-y-4" data-testid="super-admin-audit-logs-section">
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
          <input type="search" data-testid="input-search-audit-logs" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search action, email or target" aria-label="Search the audit log" className="gv-input h-11 w-full pl-10" />
        </div>
        <button type="button" onClick={() => void loadLogs()} aria-label="Refresh" title="Refresh" className="gv-btn gv-btn-ghost h-11 w-11 shrink-0 p-0">
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>
      <Pills label="Filter by kind" value={kind} onChange={setKind} options={[['all', 'Everything'], ['signin', 'Sign-ins'], ['members', 'Members'], ['settings', 'Settings'], ['problems', 'Problems']]} />

      {failed && <p role="alert" className="text-sm text-down">The log could not be loaded. Try refresh.</p>}

      <div className="gv-card overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-4 py-3 sm:px-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-mute">{loading && !logs.length ? 'Loading' : `${groups.count} ${groups.count === 1 ? 'entry' : 'entries'}${logs.length >= 150 ? ' (latest 150)' : ''}`}</p>
          {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-mute" />}
        </div>
        {!loading && groups.count === 0 && <p className="px-5 py-10 text-center text-sm text-mute">Nothing here. Try a different search or filter.</p>}
        {groups.out.map((group) => (
          <div key={group.day}>
            <p className="sticky top-0 border-b border-line bg-raised/80 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-mute backdrop-blur sm:px-5">{group.day}</p>
            <ul className="divide-y divide-line">
              {group.items.map((log) => {
                const open = openId === log.id;
                const tone = isProblem(log.action) ? 'bg-down' : isGood(log.action) ? 'bg-up' : 'bg-mute/60';
                return (
                  <li key={log.id} data-testid={`audit-log-row-${log.action}`}>
                    <button type="button" onClick={() => setOpenId(open ? null : log.id)} aria-expanded={open} className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-raised/50 sm:px-5">
                      <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${tone}`} />
                      <div className="min-w-0 flex-1">
                        <p className={`truncate text-sm ${isProblem(log.action) ? 'text-down' : 'text-ink'}`}>{readable(log.action)}</p>
                        <p className="truncate text-xs text-mute">{log.actorEmail ?? 'System'}{log.targetType ? ` · ${log.targetType.toLowerCase()}` : ''}</p>
                      </div>
                      <span className="shrink-0 text-xs text-mute" title={exact(log.createdAt)}>{new Date(log.createdAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</span>
                      <ChevronDown className={`h-4 w-4 shrink-0 text-mute transition ${open ? 'rotate-180' : ''}`} />
                    </button>
                    {open && (
                      <dl className="space-y-2 bg-raised/40 px-4 pb-4 pt-1 text-xs sm:px-5 sm:pl-10">
                        {[
                          ['When', `${exact(log.createdAt)} (${ago(log.createdAt)})`],
                          ['Who', `${log.actorEmail ?? 'System'}${log.actorRole ? ` · ${ROLE_NAME[log.actorRole] ?? log.actorRole}` : ''}`],
                          ['Target', log.targetType ? `${log.targetType}${log.targetId ? ` · ${log.targetId}` : ''}` : 'None'],
                          ['Address', log.ipAddress ?? 'Unknown'],
                          ['Code', log.action],
                        ].map(([k, v]) => (
                          <div key={k} className="flex gap-3">
                            <dt className="w-16 shrink-0 text-mute">{k}</dt>
                            <dd className="min-w-0 break-all text-ink">{v}</dd>
                          </div>
                        ))}
                        {log.metadata && Object.keys(log.metadata).length > 0 && (
                          <div className="flex gap-3">
                            <dt className="w-16 shrink-0 text-mute">Details</dt>
                            <dd className="min-w-0 flex-1"><pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-panel p-2.5 font-mono text-[11px] leading-relaxed text-ink">{JSON.stringify(log.metadata, null, 2)}</pre></dd>
                          </div>
                        )}
                      </dl>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
