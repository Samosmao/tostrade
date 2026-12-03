'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { BookOpen, BrainCircuit, CandlestickChart, ChevronDown, Crosshair, LogOut, Newspaper, Settings, ShieldCheck } from 'lucide-react';
import { LoginGate, useAuth } from '@/components/auth/LoginGate';
import { Logo } from '@/components/brand/Logo';
import { isDeskSymbol, symbolCode } from '@/lib/market/symbols';
import { ACTIVE_SYMBOL_STORAGE_KEY, useAppStore, type NavSectionId } from '@/lib/store/useAppStore';
import { useBrokerOffset } from '@/lib/store/useBrokerOffset';
import { LivePrice } from './LivePrice';
import { SignalFeedWatcher } from './SignalFeedWatcher';

export const APP_NAV: Array<{ id: NavSectionId; label: string; short: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Terminal', short: 'Terminal', icon: CandlestickChart },
  { id: 'ai', label: 'AI Analysis', short: 'AI', icon: BrainCircuit },
  { id: 'signals', label: 'Signals', short: 'Signals', icon: Crosshair },
  { id: 'news', label: 'News', short: 'News', icon: Newspaper },
  { id: 'journal', label: 'Journal', short: 'Journal', icon: BookOpen },
  { id: 'settings', label: 'Settings', short: 'Settings', icon: Settings },
];

function UserMenu() {
  const { user, role, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const initial = (user?.fullName ?? user?.email ?? 'U').slice(0, 1).toUpperCase();
  return (
    <div className="relative" ref={ref}>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-haspopup="menu"
        className="flex items-center gap-2 rounded-lg border border-line bg-raised px-2 py-1.5 text-sm hover:border-mute/40">
        <span className="grid h-6 w-6 place-items-center rounded-full bg-brand/15 text-xs font-semibold text-brand">{initial}</span>
        <ChevronDown className="h-3.5 w-3.5 text-mute" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-11 z-50 w-60 rounded-xl border border-line bg-panel p-1.5 shadow-2xl shadow-black/60">
          <div className="px-3 py-2">
            <p className="truncate text-sm text-ink">{user?.fullName ?? 'Member'}</p>
            <p className="truncate text-xs text-mute">{user?.email ?? user?.username}</p>
          </div>
          <div className="my-1 h-px bg-line" />
          {role === 'SUPER_ADMIN' && (
            <Link href="/admin" role="menuitem" className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-mute hover:bg-raised hover:text-ink">
              <ShieldCheck className="h-4 w-4" /> Admin
            </Link>
          )}
          <button type="button" role="menuitem" onClick={() => void logout()}
            className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-mute hover:bg-down/10 hover:text-down">
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

function ShellInner({ children }: { children: React.ReactNode }) {
  const active = useAppStore((s) => s.activeSection);
  const setActive = useAppStore((s) => s.setActiveSection);
  const code = symbolCode(useAppStore((s) => s.activeSymbol));
  // Reopen the market the user was last looking at (gold by default), with that market's saved broker offset.
  useEffect(() => {
    useBrokerOffset.getState().hydrate();
    try {
      const saved = window.localStorage.getItem(ACTIVE_SYMBOL_STORAGE_KEY);
      if (isDeskSymbol(saved)) useAppStore.getState().setActiveSymbol(saved);
    } catch { /* storage unavailable */ }
  }, []);
  // Sections hidden from the new nav fall back to the Terminal.
  const current = APP_NAV.some((n) => n.id === active) ? active : 'overview';

  return (
    <div className="min-h-screen bg-canvas pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0">
      <SignalFeedWatcher />
      <header className="sticky top-0 z-40 border-b border-line bg-canvas/90 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex h-14 max-w-[1680px] items-center gap-4 px-3 sm:px-5">
          <Link href="/app" className="shrink-0" aria-label="Tos Trade home"><Logo /></Link>
          <nav aria-label="Trading desk" className="hidden items-center gap-1 md:flex">
            {APP_NAV.map(({ id, label, icon: Icon }) => (
              <button key={id} type="button" onClick={() => setActive(id)} aria-current={current === id ? 'page' : undefined}
                className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm transition ${current === id ? 'bg-raised text-ink' : 'text-mute hover:text-ink'}`}>
                <Icon className={`h-4 w-4 ${current === id ? 'text-brand' : ''}`} />{label}
              </button>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            {current !== 'overview' && <div className="hidden rounded-lg border border-line bg-panel px-3 py-1.5 sm:block">
              <div className="flex items-center gap-3">
                <span className="text-xs font-semibold tracking-wider text-mute">{code}</span>
                <LivePrice size="sm" />
              </div>
            </div>}
            <UserMenu />
          </div>
        </div>
        {current !== 'overview' && <div className="border-t border-line px-3 py-2 sm:hidden">
          <div className="flex items-center gap-3"><span className="text-xs font-semibold tracking-wider text-mute">{code}</span><LivePrice size="sm" /></div>
        </div>}
      </header>

      <main className="gv-app-v2 mx-auto max-w-[1680px] px-3 py-4 sm:px-5 sm:py-5">{children}</main>

      <nav aria-label="Trading desk" className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-6 border-t border-line bg-panel/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
        {APP_NAV.map(({ id, short, icon: Icon }) => (
          <button key={id} type="button" onClick={() => setActive(id)} aria-current={current === id ? 'page' : undefined}
            className={`flex min-w-0 flex-col items-center gap-1 py-2.5 text-[10px] ${current === id ? 'text-brand' : 'text-mute'}`}>
            <Icon className="h-5 w-5" />{short}
          </button>
        ))}
      </nav>
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <LoginGate>
      <ShellInner>{children}</ShellInner>
    </LoginGate>
  );
}
