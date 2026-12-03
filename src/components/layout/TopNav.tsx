'use client';

import React from 'react';
import Link from 'next/link';
import {
  TrendingUp,
  RefreshCw,
  Sun,
  Moon,
  Globe,
  LogOut,
  Menu,
  Radio,
  ShieldAlert,
  UserCheck,
  Shield,
} from 'lucide-react';
import { useAppStore } from '@/lib/store/useAppStore';
import { UI_TRANSLATIONS } from '@/lib/i18n/translations';
import { useMarketCandles, useRefreshMarketData } from '@/lib/hooks/useMarketData';
import { useAuth } from '../auth/LoginGate';

export function TopNav() {
  const {
    theme,
    setTheme,
    language,
    setLanguage,
    activeSymbol, activeTimeframe,
    preferredProvider,
    allowDemoFallback,
    mobileMenuOpen,
    setMobileMenuOpen,
  } = useAppStore();

  const { username, role, logout } = useAuth();
  const t = UI_TRANSLATIONS[language].topBar;

  const { data, isFetching, isError } = useMarketCandles({
    timeframe: activeTimeframe,
    preferredProvider,
    allowDemoFallback,
  });

  const refreshMarket = useRefreshMarketData();

  const quote = data?.quote;
  const marketStatus = data?.marketStatus;
  const isPositive = (quote?.change ?? 0) >= 0;

  return (
    <header className="sticky top-0 z-30 bg-white dark:bg-[#0b111c] border-b border-slate-200 dark:border-slate-800 shadow-sm">
      <div className="gv-topbar">
        {/* Left: Mobile Drawer Trigger + Brand + XAU/USD Live Ticker */}
        <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="lg:hidden p-1.5 sm:p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
            aria-label="Toggle navigation menu" aria-expanded={mobileMenuOpen}
          >
            <Menu className="h-5 w-5" />
          </button>

          <div className="hidden lg:flex items-center gap-2.5 pr-2 sm:pr-3 border-r border-slate-200 dark:border-slate-800 shrink-0">
            <div className="h-8 w-8 rounded-lg bg-navy-900 dark:bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400 shrink-0">
              <TrendingUp className="h-4 w-4" />
            </div>
            <div className="hidden sm:block">
              <div className="text-sm font-bold tracking-tight text-navy-900 dark:text-white leading-none">
                TOS <span className="text-amber-600 dark:text-amber-400">TRADE</span>
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 font-medium mt-0.5">
                FOREX ANALYSIS
              </div>
            </div>
          </div>

          {/* XAU/USD Symbol & Validated Price */}
          <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="px-1.5 sm:px-2 py-0.5 text-[11px] sm:text-xs font-bold bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800 rounded">
                {activeSymbol}
              </span>
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 hidden md:inline">
                ({activeTimeframe})
              </span>
            </div>

            {isError || !quote ? (
              <span className="px-2 py-0.5 text-[11px] sm:text-xs font-bold bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-300 rounded border border-red-300 dark:border-red-800 shrink-0">
                DATA UNAVAILABLE
              </span>
            ) : (
              <div className="flex items-baseline gap-1.5 sm:gap-2 min-w-0">
                <span className="font-mono text-sm sm:text-lg font-bold text-slate-900 dark:text-white shrink-0">
                  {quote.price.toFixed(data?.digits ?? 5)}
                </span>
                {quote.isDemo && (
                  <span
                    data-testid="topnav-demo-price-badge"
                    className="px-1.5 py-0.5 bg-amber-200 dark:bg-amber-900/80 text-amber-950 dark:text-amber-200 font-extrabold text-[10px] rounded uppercase tracking-wide border border-amber-400/60 shrink-0"
                  >
                    DEMO
                  </span>
                )}
                <span
                  className={`hidden 2xl:inline-block font-mono text-xs font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                    isPositive
                      ? 'bg-green-50 dark:bg-green-950/60 text-green-700 dark:text-green-400'
                      : 'bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-400'
                  }`}
                >
                  {isPositive ? '+' : ''}
                  {quote.change.toFixed(2)} ({isPositive ? '+' : ''}
                  {quote.changePercent.toFixed(2)}%)
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Center/Right Telemetry Badges */}
        <div className="gv-header-actions flex items-center gap-1 sm:gap-2 min-w-0">
          {/* Market Open/Closed Pill */}
          {marketStatus && (
            <div
              title={marketStatus.nextEventLabel}
              className={`hidden 2xl:flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                marketStatus.isOpen
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  marketStatus.isOpen ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                }`}
              />
              <span>{data?.liveState ?? 'DISCONNECTED'}</span>
              <span className="text-slate-400 dark:text-slate-500">
                • {marketStatus.sessionName}
              </span>
            </div>
          )}

          {/* Active Provider & Indicative/Demo Badge */}
          {data && (
            <div className="hidden xl:flex min-w-0 items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
              <Radio className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              <span className="text-slate-600 dark:text-slate-300 font-medium truncate max-w-[110px] 2xl:max-w-[160px]">
                {data.providerName}
              </span>
              {data.isDemo ? (
                <span className="px-1.5 py-0.2 bg-amber-200/80 dark:bg-amber-900/70 text-amber-900 dark:text-amber-200 font-bold text-[10px] rounded uppercase">
                  DEMO
                </span>
              ) : (
                <span className="px-1.5 py-0.2 bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-200 font-semibold text-[10px] rounded uppercase">
                  INDICATIVE
                </span>
              )}
            </div>
          )}

          {/* Last Updated Time */}
          {data && (
            <div className="hidden 2xl:block whitespace-nowrap text-[11px] text-slate-500 dark:text-slate-400 font-mono">
              {t.updated}: {new Date(data.quote.timestamp * 1000).toISOString().slice(11, 19)} UTC
            </div>
          )}

          {/* Manual Refresh Button */}
          <button
            type="button"
            onClick={() => void refreshMarket(activeTimeframe)}
            disabled={isFetching}
            title={t.refresh}
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin text-amber-600' : ''}`} />
            <span className="hidden xl:inline">{isFetching ? t.refreshing : t.refresh}</span>
          </button>

          {/* Language Toggle (EN / KM) */}
          <button
            type="button"
            onClick={() => setLanguage(language === 'en' ? 'km' : 'en')}
            title="Switch Language (English / Khmer)"
            className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
          >
            <Globe className="h-3.5 w-3.5 text-amber-600" />
            <span>{language === 'en' ? 'EN' : 'ខ្មែរ'}</span>
          </button>

          {/* Theme Toggle */}
          <button
            type="button"
            onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
            title="Toggle Light/Dark Theme"
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
            aria-label="Toggle theme"
          >
            {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4 text-amber-400" />}
          </button>

          {/* User Menu, Super Admin Link & Logout */}
          {username && (
            <div className="flex items-center gap-2 pl-2 border-l border-slate-200 dark:border-slate-800">
              {role === 'SUPER_ADMIN' && (
                <Link
                  href="/admin"
                  data-testid="topnav-super-admin-link" aria-label="Super Admin"
                  className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-bold rounded-lg bg-navy-900 hover:bg-slate-800 text-amber-400 border border-amber-500/40 shadow-sm transition"
                >
                  <Shield className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">Super Admin</span>
                </Link>
              )}
              <span className="hidden 2xl:flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                <UserCheck className="h-3.5 w-3.5 text-emerald-600" />
                <span className="truncate max-w-[140px]">{username}</span>
                {role && (
                  <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700">
                    {role}
                  </span>
                )}
              </span>
              <button
                type="button"
                onClick={() => void logout()}
                title={t.logout}
                className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/50 transition"
                aria-label="Sign out"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Sub-banner disclaimer: Never label delayed/indicative data as guaranteed executable prices */}
      <div className="bg-slate-100/80 dark:bg-slate-950/80 border-t border-slate-200/70 dark:border-slate-800/80 px-3 py-1.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
        <div className="flex items-start gap-1.5 min-w-0">
          <ShieldAlert className="h-3 w-3 text-amber-600 shrink-0" />
          <span>{t.indicativeDisclaimer}</span>
        </div>
        <div className="hidden sm:flex items-center gap-3 shrink-0 font-mono text-[10px]">
          <span>Auto-Execution: DISABLED (V1)</span>
          {quote?.bid && quote?.ask && (
            <span>
              Indicative Bid/Ask: ${quote.bid.toFixed(2)} / ${quote.ask.toFixed(2)}
            </span>
          )}
        </div>
      </div>
    </header>
  );
}
