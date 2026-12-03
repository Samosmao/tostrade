'use client';

import React from 'react';
import {
  LayoutDashboard,
  CandlestickChart,
  Crosshair,
  Sliders,
  Sparkles,
  Compass,
  History,
  Settings,
  ChevronLeft,
  ChevronRight,
  X,
  Lock,
  TrendingUp,
  Layers,
  BookOpen,
} from 'lucide-react';
import { NavSectionId, useAppStore } from '@/lib/store/useAppStore';
import { UI_TRANSLATIONS } from '@/lib/i18n/translations';

export function Sidebar() {
  const {
    activeSection,
    setActiveSection,
    language,
    sidebarCollapsed,
    setSidebarCollapsed,
    mobileMenuOpen,
    setMobileMenuOpen,
    latestSignal,
  } = useAppStore();

  const t = UI_TRANSLATIONS[language].nav;

  const navItems: Array<{
    id: NavSectionId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: string;
  }> = [
    { id: 'overview', label: t.overview, icon: LayoutDashboard },
    { id: 'chart', label: t.chart, icon: CandlestickChart },
    {
      id: 'signals',
      label: t.signals,
      icon: Crosshair,
      badge:
        latestSignal && latestSignal.direction !== 'NO_TRADE'
          ? latestSignal.direction
          : undefined,
    },
    { id: 'strategy', label: t.strategyBuilder, icon: Sliders },
    { id: 'backtest', label: 'Backtest & Replay', icon: TrendingUp },
    { id: 'positions', label: 'Positions & Orders', icon: Layers },
    { id: 'journal', label: 'Journal & Analytics', icon: BookOpen },
    { id: 'ai', label: t.aiAnalysis, icon: Sparkles, badge: 'GROQ' },
    { id: 'insights', label: t.marketInsights, icon: Compass },
    { id: 'history', label: t.signalHistory, icon: History },
    { id: 'settings', label: t.settings, icon: Settings },
  ];

  const renderLinks = (isMobile = false) => (
    <nav aria-label="Trading workspace" className="flex-1 overflow-y-auto px-2 py-3 space-y-0.5">
      {navItems.map((item) => {
        const Icon = item.icon;
        const isActive = activeSection === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => setActiveSection(item.id)}
            aria-current={isActive ? "page" : undefined}
            title={sidebarCollapsed && !isMobile ? item.label : undefined}
            className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition ${
              isActive
                ? 'gv-nav-selected text-white font-semibold'
                : 'text-slate-300 hover:bg-navy-800 hover:text-white'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <Icon
                className={`h-4 w-4 shrink-0 ${
                  isActive ? 'text-gold-300' : 'text-slate-400'
                }`}
              />
              {(!sidebarCollapsed || isMobile) && (
                <span className="text-left leading-snug">{item.label}</span>
              )}
            </div>
            {(!sidebarCollapsed || isMobile) && item.badge && (
              <span
                className={`ml-2 px-1.5 py-0.5 text-[10px] font-bold rounded ${
                  isActive
                    ? 'bg-white/10 text-white'
                    : item.badge === 'BUY'
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                      : item.badge === 'SELL'
                        ? 'bg-red-500/20 text-red-300 border border-red-500/30'
                        : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                }`}
              >
                {item.badge}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );

  return (
    <>
      {/* Desktop / Tablet Sidebar */}
      <aside
        className={`hidden lg:flex flex-col gv-terminal-rail text-slate-100 border-r border-slate-800 shrink-0 transition-all duration-200 ${
          sidebarCollapsed ? 'w-14' : 'w-[174px]'
        }`}
      >
        {renderLinks(false)}

        {!sidebarCollapsed && <div className="gv-rail-foot"><Lock size={13} /> MT5 DEMO Â· XAUUSD</div>}

        {/* Collapse Toggle Footer */}
        <div className="p-2 border-t border-slate-800 flex justify-end">
          <button
            type="button"
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-navy-800 transition"
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {sidebarCollapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <ChevronLeft className="h-4 w-4" />
            )}
          </button>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-64 max-w-[80vw] bg-navy-900 text-slate-100 flex flex-col h-full shadow-2xl z-10">
            <div className="px-4 h-14 border-b border-slate-800 flex items-center justify-between">
              <span className="font-bold text-sm tracking-tight text-white">
                TOS <span className="text-amber-400">TRADE</span>
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {renderLinks(true)}
          </aside>
        </div>
      )}
    </>
  );
}
