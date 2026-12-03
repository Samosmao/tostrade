'use client';

import React from 'react';
import { AppShell } from '@/components/app/AppShell';
import { TerminalView } from '@/components/app/TerminalView';
import { AiView } from '@/components/app/AiView';
import { SignalsView } from '@/components/app/SignalsView';
import { NewsView } from '@/components/app/NewsView';
import { SettingsPanel } from '@/components/app/SettingsPanel';
import { JournalView } from '@/components/app/JournalView';
import { useAppStore } from '@/lib/store/useAppStore';

export default function TerminalPage() {
  const active = useAppStore((s) => s.activeSection);
  return (
    <AppShell>
      {active === 'ai' && <AiView />}
      {active === 'signals' && <SignalsView />}
      {active === 'news' && <NewsView />}
      {active === 'journal' && <JournalView />}
      {active === 'settings' && <SettingsPanel />}
      {!['ai', 'signals', 'news', 'journal', 'settings'].includes(active) && <TerminalView />}
    </AppShell>
  );
}
