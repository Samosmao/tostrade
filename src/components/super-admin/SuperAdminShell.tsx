'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { BrainCircuit, CandlestickChart, FileText, LayoutDashboard, Lock, LogOut, Settings, ShieldAlert, Users } from 'lucide-react';
import { LoginGate, useAuth } from '@/components/auth/LoginGate';
import { Logo } from '@/components/brand/Logo';
import { OverviewSection } from './sections/OverviewSection';
import { UsersSection } from './sections/UsersSection';
import { AiSettingsSection } from './sections/AiSettingsSection';
import { AiPanelSection } from './sections/AiPanelSection';
import { SystemSettingsSection } from './sections/SystemSettingsSection';
import { SecuritySection } from './sections/SecuritySection';
import { AuditLogsSection } from './sections/AuditLogsSection';

export type SuperAdminSectionId = 'overview' | 'users' | 'ai-settings' | 'system' | 'security' | 'audit-logs';

/** Every admin page. Used by the route to tell a real section from an old or mistyped address. */
export const ADMIN_SECTION_IDS: SuperAdminSectionId[] = ['overview', 'users', 'ai-settings', 'system', 'security', 'audit-logs'];

type NavItem = {
  id: SuperAdminSectionId;
  label: string;
  /** Short name for the phone tab bar. */
  short: string;
  hint: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
};

const NAV: NavItem[] = [
  { id: 'overview', label: 'Overview', short: 'Home', hint: 'Markets, strategies, auto trade and system health', href: '/admin', icon: LayoutDashboard },
  { id: 'users', label: 'Members', short: 'Members', hint: 'Invite people and manage their accounts', href: '/admin/users', icon: Users },
  { id: 'ai-settings', label: 'AI models', short: 'AI', hint: 'The models that confirm each signal', href: '/admin/ai-settings', icon: BrainCircuit },
  { id: 'system', label: 'Settings', short: 'Settings', hint: 'Defaults for the whole app', href: '/admin/system', icon: Settings },
  { id: 'security', label: 'Security', short: 'Security', hint: 'Two-step sign-in, sessions and key rotation', href: '/admin/security', icon: Lock },
  { id: 'audit-logs', label: 'Audit log', short: 'Log', hint: 'Who changed what, and when', href: '/admin/audit-logs', icon: FileText },
];

function Forbidden() {
  const { user, role, logout } = useAuth();
  return (
    <div data-testid="super-admin-forbidden" className="grid min-h-screen place-items-center bg-canvas p-6">
      <div className="gv-card w-full max-w-md p-7 text-center">
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-down/10 text-down">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h1 className="mt-4 font-display text-xl font-semibold">Admins only</h1>
        <p className="mt-2 text-sm leading-relaxed text-mute">
          You are signed in as <span className="text-ink">{user?.email ?? user?.username}</span> ({role ?? 'USER'}). This area needs a Super Admin account.
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <Link href="/app" className="gv-btn gv-btn-light">Open trading desk</Link>
          <button type="button" onClick={() => void logout()} className="gv-btn gv-btn-ghost">Sign out</button>
        </div>
      </div>
    </div>
  );
}

/** Desktop: one flat list. The gold bar marks where you are. */
function Sidebar({ section }: { section: SuperAdminSectionId }) {
  const { user, logout } = useAuth();
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-16 items-center justify-between px-5">
        <Link href="/admin"><Logo /></Link>
        <span className="gv-chip gv-chip-brand">ADMIN</span>
      </div>
      <nav aria-label="Admin sections" className="flex-1 overflow-y-auto px-3 py-3">
        <ul className="space-y-1">
          {NAV.map((item) => {
            const Icon = item.icon;
            const active = item.id === section;
            return (
              <li key={item.id}>
                <Link href={item.href} data-testid={`super-admin-nav-${item.id}`} aria-current={active ? 'page' : undefined}
                  className={`relative flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition ${active ? 'bg-raised text-ink' : 'text-mute hover:bg-raised/50 hover:text-ink'}`}>
                  {active && <span aria-hidden="true" className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-brand" />}
                  <Icon className={`h-[18px] w-[18px] ${active ? 'text-brand' : ''}`} />
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="space-y-2 border-t border-line p-3">
        <Link href="/app" data-testid="link-return-trading-terminal"
          className="flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium text-mute hover:bg-raised/50 hover:text-ink">
          <CandlestickChart className="h-[18px] w-[18px]" /> Trading desk
        </Link>
        <div className="flex items-center gap-3 rounded-xl bg-raised/60 px-3 py-2.5">
          <div className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand/15 text-xs font-semibold text-brand">
            {(user?.fullName ?? user?.email ?? 'A').slice(0, 1).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm text-ink">{user?.fullName ?? 'Super Admin'}</p>
            <p className="truncate text-xs text-mute">{user?.email ?? user?.username}</p>
          </div>
          <button type="button" onClick={() => void logout()} aria-label="Sign out" title="Sign out"
            className="grid h-8 w-8 place-items-center rounded-lg text-mute hover:bg-down/10 hover:text-down">
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Points "Add to Home Screen" at the admin app (gold icon, opens in /admin) while an owner is signed in here,
 * and puts the ordinary app details back on leaving. Signed-out visitors and other members never get it.
 */
function useAdminInstallIdentity(active: boolean, section: string) {
  useEffect(() => {
    if (!active) return;
    const swaps: Array<[string, string, string]> = [
      ['link[rel="manifest"]', 'href', '/admin.webmanifest'],
      ['link[rel="apple-touch-icon"]', 'href', '/icons/admin-apple-180.png'],
      ['meta[name="apple-mobile-web-app-title"]', 'content', 'Tos Admin'],
    ];
    const undo: Array<() => void> = [];
    for (const [selector, attr, value] of swaps) {
      const el = document.head.querySelector(selector);
      if (!el || el.getAttribute(attr) === value) continue;
      const before = el.getAttribute(attr);
      el.setAttribute(attr, value);
      undo.push(() => { if (before != null) el.setAttribute(attr, before); });
    }
    return () => undo.forEach((fn) => fn());
  }, [active, section]);
}

function AdminInner({ section }: { section: SuperAdminSectionId }) {
  const { role, logout } = useAuth();
  useAdminInstallIdentity(role === 'SUPER_ADMIN', section);
  if (role !== 'SUPER_ADMIN') return <Forbidden />;
  const current = NAV.find((item) => item.id === section) ?? NAV[0];

  return (
    <div className="min-h-screen bg-canvas lg:grid lg:grid-cols-[248px_1fr]">
      <aside className="sticky top-0 hidden h-screen border-r border-line bg-panel lg:block">
        <Sidebar section={section} />
      </aside>

      <div className="min-w-0">
        {/* Phone and tablet: the same bar as the trading desk, so the installed app feels like one app. */}
        <header className="sticky top-0 z-30 border-b border-line bg-canvas/90 pt-[env(safe-area-inset-top)] backdrop-blur lg:hidden">
          <div className="flex h-14 items-center gap-3 px-3 sm:px-5">
            <Link href="/admin" className="shrink-0"><Logo /></Link>
            <span className="gv-chip gv-chip-brand">ADMIN</span>
            <div className="ml-auto flex items-center gap-1.5">
              <Link href="/app" aria-label="Trading desk" title="Trading desk" className="grid h-9 w-9 place-items-center rounded-lg border border-line text-mute hover:text-ink">
                <CandlestickChart className="h-4 w-4" />
              </Link>
              <button type="button" onClick={() => void logout()} aria-label="Sign out" title="Sign out" className="grid h-9 w-9 place-items-center rounded-lg border border-line text-mute hover:text-down">
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </div>
        </header>

        <main className="gv-admin-v2 mx-auto max-w-5xl px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] pt-6 sm:px-8 lg:pb-12 lg:pt-10">
          <div className="mb-6 lg:mb-8">
            <h1 className="font-display text-2xl font-semibold tracking-tight text-ink lg:text-[28px]">{current.label}</h1>
            <p className="mt-1.5 text-sm text-mute">{current.hint}</p>
          </div>

          {section === 'overview' && <OverviewSection />}
          {section === 'users' && <UsersSection />}
          {section === 'ai-settings' && (
            <>
              <AiPanelSection />
              <details className="mt-10 border-t border-line pt-6">
                <summary className="cursor-pointer text-sm font-medium text-mute hover:text-ink">Advanced settings (limits, separate report model)</summary>
                <div className="mt-6"><AiSettingsSection /></div>
              </details>
            </>
          )}
          {section === 'system' && <SystemSettingsSection />}
          {section === 'security' && <SecuritySection />}
          {section === 'audit-logs' && <AuditLogsSection />}
        </main>

        <nav aria-label="Admin sections" className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-6 border-t border-line bg-panel/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
          {NAV.map(({ id, short, href, icon: Icon }) => (
            <Link key={id} href={href} aria-current={id === section ? 'page' : undefined}
              className={`flex min-w-0 flex-col items-center gap-1 py-2.5 text-[10px] ${id === section ? 'text-brand' : 'text-mute'}`}>
              <Icon className="h-5 w-5" />{short}
            </Link>
          ))}
        </nav>
      </div>
    </div>
  );
}

export function SuperAdminShell({ section }: { section: SuperAdminSectionId }) {
  return (
    <LoginGate>
      <AdminInner section={section} />
    </LoginGate>
  );
}
