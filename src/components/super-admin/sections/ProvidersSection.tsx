'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Radio, RefreshCw, Save, RotateCcw, CheckCircle2, AlertCircle } from 'lucide-react';

interface ProviderConfigRow {
  id: string;
  provider: 'TWELVE_DATA' | 'SECONDARY_MARKET' | 'TERTIARY_MARKET';
  displayName: string;
  enabled: boolean;
  priority: number;
  cacheTtlSeconds: number;
  cooldownSeconds: number;
  allowEnvFallback: boolean;
  requestCountTotal: number;
  errorCountTotal: number;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastErrorMessage: string | null;
}

interface SystemRoutingConfig {
  strictLiveOnlyMode: boolean;
  demoFallbackAllowed: boolean;
  autoFallbackEnabled: boolean;
}

export function ProvidersSection() {
  const [configs, setConfigs] = useState<ProviderConfigRow[]>([]);
  const [routing, setRouting] = useState<SystemRoutingConfig>({
    strictLiveOnlyMode: false,
    demoFallbackAllowed: true,
    autoFallbackEnabled: true,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadProviders = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/super-admin/providers', { cache: 'no-store' });
      const json = (await res.json()) as {
        configurations?: ProviderConfigRow[];
        systemRouting?: SystemRoutingConfig;
        error?: string;
      };
      if (res.ok && json.configurations) {
        setConfigs(json.configurations);
        if (json.systemRouting) setRouting(json.systemRouting);
      } else {
        setBanner({ type: 'error', text: json.error ?? 'Failed to load provider settings.' });
      }
    } catch {
      setBanner({ type: 'error', text: 'Network error loading provider settings.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProviders();
  }, [loadProviders]);

  const handleSave = async (resetCircuitBreakers = false) => {
    setSaving(true);
    setBanner(null);
    try {
      const res = await fetch('/api/super-admin/providers', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          providers: configs.map((c) => ({
            provider: c.provider,
            enabled: c.enabled,
            priority: Number(c.priority),
            cacheTtlSeconds: Number(c.cacheTtlSeconds),
            cooldownSeconds: Number(c.cooldownSeconds),
            allowEnvFallback: c.allowEnvFallback,
          })),
          strictLiveOnlyMode: routing.strictLiveOnlyMode,
          demoFallbackAllowed: routing.demoFallbackAllowed,
          autoFallbackEnabled: routing.autoFallbackEnabled,
          resetCircuitBreakers,
        }),
      });
      const json = (await res.json()) as {
        configurations?: ProviderConfigRow[];
        systemRouting?: SystemRoutingConfig;
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        setBanner({ type: 'error', text: json.error ?? 'Failed to update provider settings.' });
      } else {
        if (json.configurations) setConfigs(json.configurations);
        if (json.systemRouting) setRouting(json.systemRouting);
        setBanner({
          type: 'success',
          text: json.message ?? 'Provider configuration saved and active immediately.',
        });
      }
    } catch {
      setBanner({ type: 'error', text: 'Network error saving provider settings.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6" data-testid="super-admin-providers-section">
      <div className="gv-panel p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-navy-900 dark:text-white flex items-center gap-2">
            <Radio className="h-5 w-5 text-emerald-600" />
            <span>Market Data Provider Routing & Failover Control</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Configure provider priority order, cache TTLs, cooldown windows, and strict live-only
            safeguards.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleSave(true)}
            disabled={saving}
            className="px-3 py-2 text-xs font-semibold rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 flex items-center gap-1.5"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset Circuit Breakers</span>
          </button>
          <button
            type="button"
            data-testid="btn-save-providers"
            onClick={() => void handleSave(false)}
            disabled={saving}
            className="px-4 py-2 text-xs font-bold rounded-lg bg-navy-900 hover:bg-slate-800 dark:bg-amber-600 text-white shadow-sm flex items-center gap-1.5"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? 'Saving...' : 'Save Routing Configuration'}</span>
          </button>
        </div>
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

      {/* Global Routing Policy Toggles */}
      <div className="gv-panel p-4 sm:p-5 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
        <label className="flex items-start gap-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 cursor-pointer">
          <input
            type="checkbox"
            checked={routing.autoFallbackEnabled}
            onChange={(e) =>
              setRouting((prev) => ({ ...prev, autoFallbackEnabled: e.target.checked }))
            }
            className="mt-0.5 h-4 w-4 rounded text-amber-600"
          />
          <div>
            <div className="font-bold text-slate-900 dark:text-white">
              Automatic Multi-Provider Fallback
            </div>
            <div className="text-slate-500 mt-0.5">
              Automatically fail over to the next priority provider on HTTP 429 or timeout.
            </div>
          </div>
        </label>

        <label className="flex items-start gap-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 cursor-pointer">
          <input
            type="checkbox"
            checked={routing.demoFallbackAllowed}
            onChange={(e) =>
              setRouting((prev) => ({
                ...prev,
                demoFallbackAllowed: e.target.checked,
                strictLiveOnlyMode: e.target.checked ? prev.strictLiveOnlyMode : true,
              }))
            }
            className="mt-0.5 h-4 w-4 rounded text-amber-600"
          />
          <div>
            <div className="font-bold text-slate-900 dark:text-white">
              Allow Explicit Demo Mode Fallback
            </div>
            <div className="text-slate-500 mt-0.5">
              When all live APIs are unconfigured, allow clearly labeled DEMO data.
            </div>
          </div>
        </label>

        <label className="flex items-start gap-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 cursor-pointer">
          <input
            type="checkbox"
            checked={routing.strictLiveOnlyMode}
            onChange={(e) =>
              setRouting((prev) => ({
                ...prev,
                strictLiveOnlyMode: e.target.checked,
                demoFallbackAllowed: e.target.checked ? false : prev.demoFallbackAllowed,
              }))
            }
            className="mt-0.5 h-4 w-4 rounded text-amber-600"
          />
          <div>
            <div className="font-bold text-slate-900 dark:text-white">
              Strict Live-Only Mode (Block Demo Data)
            </div>
            <div className="text-slate-500 mt-0.5">
              Requires a validated live market provider; returns DATA UNAVAILABLE if all live feeds
              fail.
            </div>
          </div>
        </label>
      </div>

      {/* Provider Priority Table */}
      <div className="gv-panel overflow-hidden">
        <div className="gv-tabular overflow-x-auto" tabIndex={0} role="region" aria-label="Administrative data table">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800/70 text-slate-500 uppercase border-b border-slate-200 dark:border-slate-800">
                <th className="py-3 px-4 font-semibold">Provider</th>
                <th className="py-3 px-4 font-semibold">Enabled</th>
                <th className="py-3 px-4 font-semibold">Priority Order</th>
                <th className="py-3 px-4 font-semibold">Cache TTL (sec)</th>
                <th className="py-3 px-4 font-semibold">Cooldown (sec)</th>
                <th className="py-3 px-4 font-semibold">Env Fallback</th>
                <th className="py-3 px-4 font-semibold">Requests / Errors</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-slate-500">
                    Loading provider configurations...
                  </td>
                </tr>
              ) : (
                configs.map((c, idx) => (
                  <tr key={c.provider} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3.5 px-4">
                      <div className="font-bold text-slate-900 dark:text-white">
                        {c.displayName}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">{c.provider}</div>
                    </td>

                    <td className="py-3.5 px-4">
                      <input
                        type="checkbox"
                        checked={c.enabled}
                        onChange={(e) => {
                          const next = [...configs];
                          next[idx] = { ...c, enabled: e.target.checked };
                          setConfigs(next);
                        }}
                        className="h-4 w-4 rounded text-amber-600"
                      />
                    </td>

                    <td className="py-3.5 px-4">
                      <input
                        type="number"
                        min={1}
                        max={10}
                        value={c.priority}
                        onChange={(e) => {
                          const next = [...configs];
                          next[idx] = { ...c, priority: Number(e.target.value) };
                          setConfigs(next);
                        }}
                        className="w-16 px-2.5 py-1 font-mono text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                      />
                    </td>

                    <td className="py-3.5 px-4">
                      <input
                        type="number"
                        min={5}
                        max={3600}
                        value={c.cacheTtlSeconds}
                        onChange={(e) => {
                          const next = [...configs];
                          next[idx] = { ...c, cacheTtlSeconds: Number(e.target.value) };
                          setConfigs(next);
                        }}
                        className="w-20 px-2.5 py-1 font-mono text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                      />
                    </td>

                    <td className="py-3.5 px-4">
                      <input
                        type="number"
                        min={10}
                        max={3600}
                        value={c.cooldownSeconds}
                        onChange={(e) => {
                          const next = [...configs];
                          next[idx] = { ...c, cooldownSeconds: Number(e.target.value) };
                          setConfigs(next);
                        }}
                        className="w-20 px-2.5 py-1 font-mono text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                      />
                    </td>

                    <td className="py-3.5 px-4">
                      <input
                        type="checkbox"
                        checked={c.allowEnvFallback}
                        onChange={(e) => {
                          const next = [...configs];
                          next[idx] = { ...c, allowEnvFallback: e.target.checked };
                          setConfigs(next);
                        }}
                        className="h-4 w-4 rounded text-amber-600"
                      />
                    </td>

                    <td className="py-3.5 px-4 font-mono text-[11px]">
                      <span className="text-emerald-700 dark:text-emerald-400 font-bold">
                        {c.requestCountTotal} req
                      </span>{' '}
                      /{' '}
                      <span className="text-red-600 dark:text-red-400 font-bold">
                        {c.errorCountTotal} err
                      </span>
                      {c.lastErrorMessage && (
                        <div className="text-[10px] text-amber-700 truncate max-w-[180px]">
                          {c.lastErrorMessage}
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
