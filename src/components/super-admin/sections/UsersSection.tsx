'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Ban, Check, ChevronRight, Copy, Eye, EyeOff, KeyRound, Loader2, LogOut, RefreshCw, Search, ShieldCheck, Sparkles, Trash2, UserCheck, UserPlus, UserX } from 'lucide-react';
import { useAuth } from '@/components/auth/LoginGate';
import { Block, NoticeBar, Pills, ROLE_NAME, Sheet, ago, exact, useDebounced, type Notice } from '../ui';

interface LoginHistoryItem {
  id: string;
  emailAttempted: string;
  success: boolean;
  failureReason: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
}

type Role = 'SUPER_ADMIN' | 'ADMIN' | 'USER';
type Status = 'ACTIVE' | 'SUSPENDED' | 'DISABLED';

interface ManagedUser {
  id: string;
  fullName: string;
  email: string;
  role: Role;
  status: Status;
  mfaEnabled: boolean;
  aiAccessAllowed: boolean;
  aiQuotaOverride: number | null;
  lastLoginAt: string | null;
  lastActivityAt: string | null;
  createdAt: string;
  activeSessionsCount: number;
  totalLoginEvents: number;
  recentLoginHistory: LoginHistoryItem[];
}

const STATUS_CHIP: Record<Status, string> = { ACTIVE: 'gv-chip-up', SUSPENDED: 'gv-chip-brand', DISABLED: 'gv-chip-down' };
const STATUS_NAME: Record<Status, string> = { ACTIVE: 'Active', SUSPENDED: 'Suspended', DISABLED: 'Disabled' };

function Avatar({ name, dim }: { name: string; dim?: boolean }) {
  return (
    <div className={`grid h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-semibold ${dim ? 'bg-raised text-mute' : 'bg-brand/15 text-brand'}`}>
      {name.trim().slice(0, 1).toUpperCase() || '?'}
    </div>
  );
}

function Switch({ on, onChange, label }: { on: boolean; onChange: () => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={onChange}
      className={`relative h-6 w-11 shrink-0 rounded-full transition ${on ? 'bg-brand' : 'bg-raised ring-1 ring-inset ring-line'}`}>
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? 'left-[22px]' : 'left-0.5'}`} />
    </button>
  );
}

/** Members: one tidy list, and everything you can do to a member in a single panel. */
export function UsersSection() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'' | Role>('');
  const [statusFilter, setStatusFilter] = useState<'' | Status>('');
  const query = useDebounced(search);

  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ fullName: '', email: '', password: '', role: 'USER' as Role, status: 'ACTIVE' as Status });
  const [showPassword, setShowPassword] = useState(false);

  const [openId, setOpenId] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [resetToken, setResetToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmDisable, setConfirmDisable] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set('search', query.trim());
      if (roleFilter) params.set('role', roleFilter);
      if (statusFilter) params.set('status', statusFilter);
      const res = await fetch(`/api/super-admin/users?${params.toString()}`, { cache: 'no-store' });
      const json = (await res.json().catch(() => null)) as { users?: ManagedUser[]; error?: string } | null;
      if (res.ok && json?.users) setUsers(json.users);
      else setNotice({ type: 'error', text: json?.error ?? 'Could not load members.' });
    } catch {
      setNotice({ type: 'error', text: 'Could not reach the server.' });
    } finally {
      setLoading(false);
    }
  }, [query, roleFilter, statusFilter]);

  useEffect(() => { void fetchUsers(); }, [fetchUsers]);
  useEffect(() => { if (!confirmDisable) return; const t = setTimeout(() => setConfirmDisable(false), 4000); return () => clearTimeout(t); }, [confirmDisable]);

  const open = users.find((u) => u.id === openId) ?? null;
  const closeMember = () => { setOpenId(null); setNewPassword(''); setResetToken(null); setConfirmDisable(false); setConfirmDelete(false); };

  const createUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/super-admin/users', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
      const json = (await res.json().catch(() => null)) as { user?: ManagedUser; error?: string } | null;
      if (!res.ok) { setNotice({ type: 'error', text: json?.error ?? 'Could not create the account.' }); return; }
      setNotice({ type: 'success', text: `Account created for ${json?.user?.email ?? form.email}.` });
      setForm({ fullName: '', email: '', password: '', role: 'USER', status: 'ACTIVE' });
      setCreating(false);
      await fetchUsers();
    } catch {
      setNotice({ type: 'error', text: 'Could not reach the server.' });
    } finally {
      setBusy(false);
    }
  };

  const patchUser = async (userId: string, payload: Record<string, unknown>, done: string) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/super-admin/users/${userId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const json = (await res.json().catch(() => null)) as { error?: string; message?: string; oneTimeResetToken?: string } | null;
      if (!res.ok) { setNotice({ type: 'error', text: json?.error ?? 'The change was not saved.' }); return false; }
      if (json?.oneTimeResetToken) setResetToken(json.oneTimeResetToken);
      setNotice({ type: 'success', text: json?.message ?? done });
      await fetchUsers();
      return true;
    } catch {
      setNotice({ type: 'error', text: 'Could not reach the server.' });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const deleteUser = async (u: ManagedUser) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/super-admin/users/${u.id}`, { method: 'DELETE' });
      const json = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) { setNotice({ type: 'error', text: json?.error ?? 'The account was not deleted.' }); setConfirmDelete(false); return; }
      closeMember();
      setNotice({ type: 'success', text: `${u.email} was deleted.` });
      await fetchUsers();
    } catch {
      setNotice({ type: 'error', text: 'Could not reach the server.' });
    } finally {
      setBusy(false);
    }
  };

  const copyToken = async () => {
    if (!resetToken) return;
    try { await navigator.clipboard.writeText(resetToken); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* copy by hand */ }
  };

  const field = 'gv-input h-11 w-full';

  return (
    <div className="space-y-4" data-testid="super-admin-users-section">
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
          <input type="search" data-testid="input-search-users" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or email" aria-label="Search members" className={`${field} pl-10`} />
        </div>
        <button type="button" onClick={() => void fetchUsers()} aria-label="Refresh" title="Refresh" className="gv-btn gv-btn-ghost h-11 w-11 shrink-0 p-0">
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
        <button type="button" data-testid="btn-open-create-user" onClick={() => setCreating(true)} className="gv-btn gv-btn-light h-11 shrink-0 px-4 text-sm">
          <UserPlus className="h-4 w-4" /> <span className="hidden sm:inline">New member</span><span className="sm:hidden">New</span>
        </button>
      </div>

      <div className="space-y-2">
        <Pills label="Filter by role" value={roleFilter} onChange={setRoleFilter} options={[['', 'All roles'], ['SUPER_ADMIN', 'Owners'], ['ADMIN', 'Admins'], ['USER', 'Members']]} />
        <Pills label="Filter by status" value={statusFilter} onChange={setStatusFilter} options={[['', 'Any status'], ['ACTIVE', 'Active'], ['SUSPENDED', 'Suspended'], ['DISABLED', 'Disabled']]} />
      </div>

      {!open && !creating && <NoticeBar notice={notice} onClose={() => setNotice(null)} />}

      <div className="gv-card overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-4 py-3 sm:px-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-mute">{loading && !users.length ? 'Loading' : `${users.length} ${users.length === 1 ? 'person' : 'people'}`}</p>
          {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-mute" />}
        </div>
        {!loading && users.length === 0 && <p className="px-5 py-10 text-center text-sm text-mute">Nobody matches. Try a different search or filter.</p>}
        <ul className="divide-y divide-line">
          {users.map((u) => (
            <li key={u.id} data-testid={`user-row-${u.email}`}>
              <button type="button" onClick={() => setOpenId(u.id)} className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition hover:bg-raised/50 sm:px-5">
                <Avatar name={u.fullName || u.email} dim={u.status !== 'ACTIVE'} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium text-ink">{u.fullName}</span>
                    {u.role !== 'USER' && <span className="gv-chip gv-chip-brand shrink-0">{ROLE_NAME[u.role]}</span>}
                  </div>
                  <p className="truncate text-xs text-mute">{u.email}</p>
                  <p className="mt-1 truncate text-[11px] text-mute sm:hidden">Last sign-in {ago(u.lastLoginAt)}</p>
                </div>
                <div className="hidden shrink-0 text-right text-xs text-mute sm:block">
                  <p>Last sign-in {ago(u.lastLoginAt)}</p>
                  <p className="mt-0.5">{u.activeSessionsCount} signed in{u.mfaEnabled ? ' · 2-step on' : ''}</p>
                </div>
                <span data-testid={`user-status-${u.email}`} className={`gv-chip shrink-0 ${STATUS_CHIP[u.status]}`}>{STATUS_NAME[u.status]}</span>
                <ChevronRight className="h-4 w-4 shrink-0 text-mute" />
              </button>
            </li>
          ))}
        </ul>
      </div>

      {creating && (
        <Sheet title="New member" subtitle="They sign in with this email and password." onClose={() => setCreating(false)}>
          <form onSubmit={createUser} data-testid="form-create-user" className="space-y-4">
            <NoticeBar notice={notice} onClose={() => setNotice(null)} />
            <div>
              <label htmlFor="nm-name" className="gv-label">Full name</label>
              <input id="nm-name" data-testid="input-new-user-fullname" className={field} value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} required autoComplete="off" />
            </div>
            <div>
              <label htmlFor="nm-email" className="gv-label">Email</label>
              <input id="nm-email" type="email" inputMode="email" data-testid="input-new-user-email" className={field} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required autoComplete="off" placeholder="name@example.com" />
            </div>
            <div>
              <label htmlFor="nm-pass" className="gv-label">Password</label>
              <div className="relative">
                <input id="nm-pass" type={showPassword ? 'text' : 'password'} data-testid="input-new-user-password" className={`${field} pr-11`} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required autoComplete="new-password" />
                <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'} className="absolute right-1.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-mute hover:text-ink">
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <p className="mt-1.5 text-xs text-mute">At least 10 characters with upper case, lower case and a number.</p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="nm-role" className="gv-label">Role</label>
                <select id="nm-role" data-testid="select-new-user-role" className={field} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
                  <option value="USER">Member</option>
                  <option value="ADMIN">Admin</option>
                  <option value="SUPER_ADMIN">Owner</option>
                </select>
              </div>
              <div>
                <label htmlFor="nm-status" className="gv-label">Status</label>
                <select id="nm-status" className={field} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as Status })}>
                  <option value="ACTIVE">Active</option>
                  <option value="SUSPENDED">Suspended</option>
                  <option value="DISABLED">Disabled</option>
                </select>
              </div>
            </div>
            <div className="flex gap-2 pt-1">
              <button type="button" onClick={() => setCreating(false)} className="gv-btn gv-btn-ghost h-11 flex-1 text-sm">Cancel</button>
              <button type="submit" data-testid="btn-submit-create-user" disabled={busy} className="gv-btn gv-btn-light h-11 flex-1 text-sm">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />} Create account
              </button>
            </div>
          </form>
        </Sheet>
      )}

      {open && (
        <Sheet title={open.fullName} subtitle={open.email} onClose={closeMember}>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <span className={`gv-chip ${STATUS_CHIP[open.status]}`}>{STATUS_NAME[open.status]}</span>
            <span className="gv-chip gv-chip-mute">{ROLE_NAME[open.role]}</span>
            <span className={`gv-chip ${open.mfaEnabled ? 'gv-chip-up' : 'gv-chip-mute'}`}><ShieldCheck className="h-3 w-3" /> 2-step {open.mfaEnabled ? 'on' : 'off'}</span>
          </div>
          <div className="mb-4 grid grid-cols-3 gap-2 text-center">
            {[['Last sign-in', ago(open.lastLoginAt)], ['Signed in now', String(open.activeSessionsCount)], ['Joined', new Date(open.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })]].map(([k, v]) => (
              <div key={k} className="rounded-xl bg-raised/60 px-2 py-2.5">
                <p className="truncate text-sm font-medium text-ink">{v}</p>
                <p className="mt-0.5 text-[10px] uppercase tracking-wider text-mute">{k}</p>
              </div>
            ))}
          </div>
          <NoticeBar notice={notice} onClose={() => setNotice(null)} />

          <div className="mt-4">
            <Block title="Access">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm text-ink">Role</p>
                    <p className="text-xs text-mute">Owners can open this admin area.</p>
                  </div>
                  <select aria-label={`Change role for ${open.email}`} value={open.role} disabled={busy}
                    onChange={(e) => void patchUser(open.id, { action: 'CHANGE_ROLE', role: e.target.value }, `${open.email} is now ${ROLE_NAME[e.target.value]}.`)}
                    className="gv-input h-10 w-36">
                    <option value="USER">Member</option>
                    <option value="ADMIN">Admin</option>
                    <option value="SUPER_ADMIN">Owner</option>
                  </select>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="flex items-center gap-1.5 text-sm text-ink"><Sparkles className="h-3.5 w-3.5 text-brand" /> AI analysis</p>
                    <p className="text-xs text-mute">May use the AI page and its daily quota.</p>
                  </div>
                  <Switch on={open.aiAccessAllowed} label="AI analysis access" onChange={() => void patchUser(open.id, { aiAccessAllowed: !open.aiAccessAllowed }, `AI access ${open.aiAccessAllowed ? 'removed from' : 'given to'} ${open.email}.`)} />
                </div>
              </div>
            </Block>

            <Block title="Account" hint="Suspending signs the member out and blocks sign-in until you activate them again.">
              <div className="flex flex-wrap gap-2">
                {open.status !== 'ACTIVE' ? (
                  <button type="button" disabled={busy} data-testid={`btn-activate-${open.email}`} onClick={() => void patchUser(open.id, { action: 'CHANGE_STATUS', status: 'ACTIVE' }, `${open.email} is active again.`)} className="gv-btn gv-btn-light h-10 px-4 text-sm"><UserCheck className="h-4 w-4" /> Activate</button>
                ) : (
                  <button type="button" disabled={busy} data-testid={`btn-suspend-${open.email}`} onClick={() => void patchUser(open.id, { action: 'CHANGE_STATUS', status: 'SUSPENDED' }, `${open.email} is suspended and signed out.`)} className="gv-btn gv-btn-ghost h-10 px-4 text-sm"><Ban className="h-4 w-4" /> Suspend</button>
                )}
                <button type="button" disabled={busy || open.activeSessionsCount === 0} data-testid={`btn-revoke-sessions-${open.email}`} onClick={() => void patchUser(open.id, { action: 'REVOKE_SESSIONS' }, `${open.email} is signed out everywhere.`)} className="gv-btn gv-btn-ghost h-10 px-4 text-sm"><LogOut className="h-4 w-4" /> Sign out everywhere</button>
                {open.status !== 'DISABLED' && (
                  <button type="button" disabled={busy} data-testid={`btn-disable-${open.email}`}
                    onClick={() => { if (!confirmDisable) { setConfirmDisable(true); return; } setConfirmDisable(false); void patchUser(open.id, { action: 'CHANGE_STATUS', status: 'DISABLED' }, `${open.email} is disabled.`); }}
                    className={`gv-btn h-10 px-4 text-sm ${confirmDisable ? 'bg-down text-white' : 'gv-btn-ghost text-down'}`}><UserX className="h-4 w-4" /> {confirmDisable ? 'Tap again to disable' : 'Disable'}</button>
                )}
              </div>
            </Block>

            <Block title="Password" hint="Set a new password yourself, or make a one-time code the member uses to choose their own. Either way they are signed out.">
              <div className="flex gap-2">
                <input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="New password" aria-label="New password" autoComplete="new-password" className="gv-input h-10 min-w-0 flex-1" />
                <button type="button" disabled={busy || newPassword.length < 10} onClick={async () => { if (await patchUser(open.id, { action: 'RESET_PASSWORD', newPassword }, `Password changed for ${open.email}.`)) setNewPassword(''); }} className="gv-btn gv-btn-light h-10 shrink-0 px-4 text-sm"><KeyRound className="h-4 w-4" /> Set</button>
              </div>
              <button type="button" disabled={busy} onClick={() => void patchUser(open.id, { action: 'GENERATE_RESET_TOKEN' }, 'One-time code created.')} className="mt-2 text-xs font-medium text-brand hover:underline">Make a one-time reset code (valid 30 minutes)</button>
              {resetToken && (
                <div className="mt-3 rounded-xl border border-brand/30 bg-brand/10 p-3">
                  <p className="text-xs text-mute">Shown once. Send it to the member privately.</p>
                  <div className="mt-2 flex items-center gap-2">
                    <code className="min-w-0 flex-1 break-all font-mono text-xs text-ink">{resetToken}</code>
                    <button type="button" onClick={() => void copyToken()} className="gv-btn gv-btn-ghost h-8 shrink-0 px-2.5 text-xs">{copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} {copied ? 'Copied' : 'Copy'}</button>
                  </div>
                </div>
              )}
            </Block>

            {open.email.toLowerCase() !== (me?.email ?? '').toLowerCase() && (
              <Block title="Delete" hint="Removes the account for good. Use Suspend or Disable if they may come back.">
                {!confirmDelete ? (
                  <button type="button" disabled={busy} data-testid={`btn-delete-${open.email}`} onClick={() => setConfirmDelete(true)} className="gv-btn gv-btn-ghost h-10 px-4 text-sm text-down"><Trash2 className="h-4 w-4" /> Delete member</button>
                ) : (
                  <div className="rounded-xl border border-down/40 bg-down/10 p-3.5">
                    <p className="text-sm font-medium text-ink">Delete {open.email}?</p>
                    <p className="mt-1 text-xs leading-relaxed text-mute">This also removes their linked Exness key, auto trade settings, journal, drawings and notification devices. It cannot be undone.</p>
                    <div className="mt-3 flex gap-2">
                      <button type="button" onClick={() => setConfirmDelete(false)} className="gv-btn gv-btn-ghost h-10 flex-1 text-sm">Keep</button>
                      <button type="button" disabled={busy} onClick={() => void deleteUser(open)} className="gv-btn h-10 flex-1 bg-down text-sm text-white">
                        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Delete for good
                      </button>
                    </div>
                  </div>
                )}
              </Block>
            )}

            <Block title="Recent sign-ins">
              {open.recentLoginHistory.length === 0 ? <p className="text-sm text-mute">No sign-ins recorded yet.</p> : (
                <ul className="divide-y divide-line">
                  {open.recentLoginHistory.map((h) => (
                    <li key={h.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-sm text-ink" title={exact(h.createdAt)}>{ago(h.createdAt)}</p>
                        <p className="truncate text-xs text-mute">{h.ipAddress ?? 'Unknown address'}{h.failureReason ? ` · ${h.failureReason}` : ''}</p>
                      </div>
                      <span className={`gv-chip shrink-0 ${h.success ? 'gv-chip-up' : 'gv-chip-down'}`}>{h.success ? 'Signed in' : 'Failed'}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Block>
          </div>
        </Sheet>
      )}
    </div>
  );
}
