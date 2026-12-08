'use client';

import React from 'react';
import { LogOut, PlugZap } from 'lucide-react';
import { useAuth } from '@/components/auth/LoginGate';
import { useAppStore } from '@/lib/store/useAppStore';
import { AutoTradeCard } from './AutoTradeCard';
import { ExnessLinkCard } from './ExnessLinkCard';
import { ChangePasswordCard } from './ChangePasswordCard';
import { InstallAppCard } from '@/components/pwa/InstallApp';
import { NotificationsCard } from '@/components/pwa/NotificationsCard';
import { BUILTIN_STRATEGY_PRESETS } from '@/lib/strategies/presets';
import type { Timeframe } from '@/types/market';

function Row({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <p className="text-sm text-ink">{title}</p>
        {hint && <p className="text-xs text-mute">{hint}</p>}
      </div>
      <div className="sm:w-64">{children}</div>
    </div>
  );
}

function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: Array<[T, string]>; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex rounded-lg border border-line bg-raised p-0.5">
      {options.map(([v, text]) => (
        <button key={v} type="button" onClick={() => onChange(v)} aria-pressed={value === v}
          className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium ${value === v ? 'bg-panel text-ink' : 'text-mute'}`}>{text}</button>
      ))}
    </div>
  );
}

export function SettingsPanel() {
  const { user, role, logout } = useAuth();
  const { language, setLanguage, activeTimeframe, setActiveTimeframe, selectedStrategyId, setSelectedStrategyId, customStrategies } = useAppStore();
  const strategies = [...BUILTIN_STRATEGY_PRESETS, ...customStrategies];

  return (
    <section aria-label="Settings" className="mx-auto max-w-3xl space-y-4">
      <h1 className="font-display text-lg font-semibold">Settings</h1>

      <div className="gv-card px-5">
        <h2 className="pt-4 text-xs font-semibold uppercase tracking-wider text-mute">Account</h2>
        <div className="divide-y divide-line">
          <Row title={user?.fullName ?? 'Member'} hint={user?.email ?? user?.username}>
            <div className="flex items-center justify-between gap-2 sm:justify-end">
              <span className="gv-chip gv-chip-mute">{role === 'SUPER_ADMIN' ? 'Owner' : role === 'ADMIN' ? 'Admin' : 'Member'}</span>
              <button type="button" onClick={() => void logout()} className="gv-btn gv-btn-ghost h-8 px-3 text-xs"><LogOut className="h-3.5 w-3.5" /> Sign out</button>
            </div>
          </Row>
        </div>
      </div>

      <ChangePasswordCard />

      <div className="gv-card px-5">
        <h2 className="pt-4 text-xs font-semibold uppercase tracking-wider text-mute">Trading</h2>
        <div className="divide-y divide-line">
          <Row title="Default timeframe" hint="Used by the chart and new signals.">
            <Segmented label="Default timeframe" value={activeTimeframe} onChange={(v: Timeframe) => setActiveTimeframe(v)}
              options={[['M5', 'M5'], ['M15', 'M15'], ['H1', 'H1'], ['H4', 'H4']]} />
          </Row>
          <Row title="Signal strategy" hint="The rules used when you tap Generate.">
            <select aria-label="Signal strategy" className="gv-input h-9" value={selectedStrategyId} onChange={(e) => setSelectedStrategyId(e.target.value)}>
              {strategies.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Row>
        </div>
      </div>

      <div className="gv-card px-5">
        <h2 className="pt-4 text-xs font-semibold uppercase tracking-wider text-mute">Display</h2>
        <div className="divide-y divide-line">
          <Row title="AI analysis language" hint="You can also switch on the AI page.">
            <Segmented label="Language" value={language} onChange={setLanguage} options={[['en', 'English'], ['km', 'ខ្មែរ']]} />
          </Row>
        </div>
      </div>

      <InstallAppCard />
      <NotificationsCard />

      {/* Shown to everyone: the card itself says when the admin has not enabled auto trade for this member. */}
      <AutoTradeCard />
      <ExnessLinkCard />
    </section>
  );
}
