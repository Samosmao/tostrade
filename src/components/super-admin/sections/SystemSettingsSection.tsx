'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Settings, Save, CheckCircle2, AlertCircle } from 'lucide-react';

interface SystemSettingData {
  maintenanceMode: boolean;
  allowNewRegistrations: boolean;
  defaultChartTimeframe: 'M1' | 'M5' | 'M15' | 'M30' | 'H1' | 'H4' | 'D1' | 'W1';
  defaultTheme: 'light' | 'dark';
  defaultLanguage: 'EN' | 'KM' | 'BILINGUAL';
  refreshIntervalSeconds: number;
  signalAlertPopupEnabled: boolean;
  strictLiveOnlyMode: boolean;
  demoFallbackAllowed: boolean;
  autoFallbackEnabled: boolean;
}

export function SystemSettingsSection() {
  const [settings, setSettings] = useState<SystemSettingData>({
    maintenanceMode: false,
    allowNewRegistrations: false,
    defaultChartTimeframe: 'M15',
    defaultTheme: 'light',
    defaultLanguage: 'EN',
    refreshIntervalSeconds: 30,
    signalAlertPopupEnabled: true,
    strictLiveOnlyMode: false,
    demoFallbackAllowed: true,
    autoFallbackEnabled: true,
  });
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadSettings = useCallback(async () => {
    try {
      const res = await fetch('/api/super-admin/system', { cache: 'no-store' });
      const json = (await res.json()) as { systemSetting?: SystemSettingData };
      if (res.ok && json.systemSetting) {
        setSettings(json.systemSetting);
      }
    } catch {
      // Ignore initial error
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setBanner(null);
    try {
      const res = await fetch('/api/super-admin/system', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      const json = (await res.json()) as {
        systemSetting?: SystemSettingData;
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        setBanner({ type: 'error', text: json.error ?? 'Failed to save system settings.' });
      } else {
        if (json.systemSetting) setSettings(json.systemSetting);
        setBanner({
          type: 'success',
          text: json.message ?? 'System settings saved to PostgreSQL.',
        });
      }
    } catch {
      setBanner({ type: 'error', text: 'Network error saving system settings.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSave}
      className="space-y-6"
      data-testid="super-admin-system-section"
    >
      <div className="gv-panel p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-navy-900 dark:text-white flex items-center gap-2">
            <Settings className="h-5 w-5 text-amber-600" />
            <span>Global Platform & Terminal Defaults</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Configure maintenance mode, registration policies, and default trading dashboard
            preferences.
          </p>
        </div>
        <button
          type="submit"
          data-testid="btn-save-system-settings"
          disabled={saving}
          className="px-4 py-2 text-xs font-bold rounded-lg bg-navy-900 hover:bg-slate-800 dark:bg-amber-600 text-white shadow-sm flex items-center gap-1.5"
        >
          <Save className="h-3.5 w-3.5" />
          <span>{saving ? 'Saving...' : 'Save System Settings'}</span>
        </button>
      </div>

      {banner && (
        <div
          role="alert"
          className={`p-3.5 rounded-xl border text-xs font-medium flex items-center gap-2.5 ${
            banner.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800'
              : 'bg-red-50 dark:bg-red-950/50 text-red-800 dark:text-red-200 border-red-200 dark:border-red-800'
          }`}
        >
          {banner.type === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
          )}
          <span>{banner.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
        <div className="gv-panel p-4 sm:p-5 space-y-4">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Terminal Defaults & Refresh Interval
          </h3>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Default Chart Timeframe
              </label>
              <select
                data-testid="select-system-timeframe"
                value={settings.defaultChartTimeframe}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    defaultChartTimeframe: e.target.value as SystemSettingData['defaultChartTimeframe'],
                  })
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                {(['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1'] as const).map((tf) => (
                  <option key={tf} value={tf}>
                    {tf}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Default Theme
              </label>
              <select
                value={settings.defaultTheme}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    defaultTheme: e.target.value as 'light' | 'dark',
                  })
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="light">Classic Light (Navy/Gold)</option>
                <option value="dark">Institutional Dark</option>
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Default Language
              </label>
              <select
                value={settings.defaultLanguage}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    defaultLanguage: e.target.value as 'EN' | 'KM' | 'BILINGUAL',
                  })
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="EN">English (EN)</option>
                <option value="KM">Khmer (ភាសាខ្មែរ)</option>
                <option value="BILINGUAL">Bilingual Side-by-Side</option>
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Market Refresh Interval (sec)
              </label>
              <input
                type="number"
                min={5}
                max={300}
                value={settings.refreshIntervalSeconds}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    refreshIntervalSeconds: Number(e.target.value),
                  })
                }
                className="w-full px-3 py-2 font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
          </div>
        </div>

        <div className="gv-panel p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Operational & Access Controls
          </h3>

          <label className="flex items-center gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.maintenanceMode}
              onChange={(e) =>
                setSettings({ ...settings, maintenanceMode: e.target.checked })
              }
              className="h-4 w-4 rounded text-amber-600"
            />
            <div>
              <div className="font-bold text-slate-900 dark:text-white">
                Platform Maintenance Mode
              </div>
              <div className="text-slate-500">
                Displays a maintenance notice to non-admin users while allowing Super Admin access.
              </div>
            </div>
          </label>

          <label className="flex items-center gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.allowNewRegistrations}
              onChange={(e) =>
                setSettings({ ...settings, allowNewRegistrations: e.target.checked })
              }
              className="h-4 w-4 rounded text-amber-600"
            />
            <div>
              <div className="font-bold text-slate-900 dark:text-white">
                Allow Public Self-Registration
              </div>
              <div className="text-slate-500">
                Keep disabled for private institutional deployments (users provisioned by Admin).
              </div>
            </div>
          </label>

          <label className="flex items-center gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.signalAlertPopupEnabled}
              onChange={(e) =>
                setSettings({ ...settings, signalAlertPopupEnabled: e.target.checked })
              }
              className="h-4 w-4 rounded text-amber-600"
            />
            <div>
              <div className="font-bold text-slate-900 dark:text-white">
                Signal Alert Popup Default Enabled
              </div>
              <div className="text-slate-500">
                Enables visual BUY/SELL confluence alert popups by default for new sessions.
              </div>
            </div>
          </label>
        </div>
      </div>
    </form>
  );
}
