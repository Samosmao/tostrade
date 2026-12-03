'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  KeyRound,
  ShieldCheck,
  RefreshCw,
  Trash2,
  Play,
  Power,
  CheckCircle2,
  AlertCircle,
  Lock,
} from 'lucide-react';

interface PublicProviderKeyStatus {
  provider: 'GROQ' | 'TWELVE_DATA' | 'SECONDARY_MARKET' | 'TERTIARY_MARKET';
  displayName: string;
  keyCount?: number;
  isMarketProvider: boolean;
  configured: boolean;
  source: 'DATABASE_VAULT' | 'ENV_FALLBACK' | 'UNAVAILABLE';
  enabled: boolean;
  priority: number | null;
  cacheTtlSeconds: number | null;
  maskedPreview: string | null;
  encryptionVersion: number | null;
  connectionStatus: string;
  lastTestedAt: string | null;
  lastSuccessfulAt: string | null;
  lastError: string | null;
  updatedAt: string | null;
}

export function ApiKeysSection() {
  const [providers, setProviders] = useState<PublicProviderKeyStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [keyInputs, setKeyInputs] = useState<Record<string, string>>({});
  const [busyProvider, setBusyProvider] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadStatuses = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/super-admin/api-keys', { cache: 'no-store' });
      const json = (await res.json()) as {
        providers?: PublicProviderKeyStatus[];
        error?: string;
      };
      if (res.ok && json.providers) {
        setProviders(json.providers);
      } else {
        setBanner({ type: 'error', text: json.error ?? 'Failed to load API key statuses.' });
      }
    } catch {
      setBanner({ type: 'error', text: 'Network error loading API key statuses.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatuses();
  }, [loadStatuses]);

  const handleSaveKey = async (providerId: PublicProviderKeyStatus['provider']) => {
    if(busyProvider)return;
    const rawKey = (keyInputs[providerId] ?? '').trim();
    if (!rawKey || rawKey.length < 4) {
      setBanner({
        type: 'error',
        text: `Please enter a valid API key (minimum 4 characters) for ${providerId}.`,
      });
      return;
    }

    setBusyProvider(providerId);
    setBanner(null);
    try {
      const res = await fetch('/api/super-admin/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: providerId,
          apiKey: rawKey,
          enabled: true,
        }),
      });
      const json = (await res.json()) as {
        providers?: PublicProviderKeyStatus[];
        message?: string;
        error?: string;
      };

      // Immediately clear the password input field after submission for security
      setKeyInputs((prev) => ({ ...prev, [providerId]: '' }));

      if (!res.ok) {
        setBanner({ type: 'error', text: json.error ?? 'Failed to save API key.' });
      } else {
        if (json.providers) setProviders(json.providers);
        setBanner({
          type: 'success',
          text:
            json.message ??
            `${providerId} API key encrypted with AES-256-GCM and activated immediately.`,
        });
      }
    } catch {
      setBanner({ type: 'error', text: 'Network error while saving encrypted API key.' });
    } finally {
      setBusyProvider(null);
    }
  };

  const handleToggleEnabled = async (
    providerId: PublicProviderKeyStatus['provider'],
    enabled: boolean
  ) => {
    setBusyProvider(providerId);
    setBanner(null);
    try {
      const res = await fetch('/api/super-admin/api-keys', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: providerId, enabled }),
      });
      const json = (await res.json()) as {
        providers?: PublicProviderKeyStatus[];
        error?: string;
      };
      if (!res.ok) {
        setBanner({ type: 'error', text: json.error ?? 'Failed to update provider state.' });
      } else {
        if (json.providers) setProviders(json.providers);
        setBanner({
          type: 'success',
          text: `${providerId} ${enabled ? 'enabled' : 'disabled'} dynamically without server restart.`,
        });
      }
    } catch {
      setBanner({ type: 'error', text: 'Network error updating provider state.' });
    } finally {
      setBusyProvider(null);
    }
  };

  const handleTestConnection = async (providerId: PublicProviderKeyStatus['provider']) => {
    setBusyProvider(providerId);
    setBanner(null);
    try {
      const candidateKey = (keyInputs[providerId] ?? '').trim();
      const res = await fetch('/api/super-admin/api-keys/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: providerId,
          ...(candidateKey ? { candidateApiKey: candidateKey } : {}),
        }),
      });
      const json = (await res.json()) as {
        testResult?: {
          success: boolean;
          statusLabel: string;
          latencyMs: number;
          message: string;
        };
        providers?: PublicProviderKeyStatus[];
        error?: string;
      };
      if (json.providers) setProviders(json.providers);
      if (json.testResult) {
        setBanner({
          type: json.testResult.success ? 'success' : 'error',
          text: `[${providerId} — ${json.testResult.statusLabel}] ${json.testResult.message}`,
        });
      } else if (!res.ok) {
        setBanner({ type: 'error', text: json.error ?? 'Connection test failed.' });
      }
    } catch {
      setBanner({ type: 'error', text: 'Network error during server-side connection test.' });
    } finally {
      setBusyProvider(null);
    }
  };

  const handleDeleteKey = async (providerId: PublicProviderKeyStatus['provider']) => {
    setBusyProvider(providerId);
    setBanner(null);
    try {
      const res = await fetch('/api/super-admin/api-keys', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: providerId }),
      });
      const json = (await res.json()) as {
        providers?: PublicProviderKeyStatus[];
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        setBanner({ type: 'error', text: json.error ?? 'Failed to remove key.' });
      } else {
        if (json.providers) setProviders(json.providers);
        setBanner({
          type: 'success',
          text: json.message ?? `Removed stored encrypted key for ${providerId}.`,
        });
      }
    } catch {
      setBanner({ type: 'error', text: 'Network error removing stored key.' });
    } finally {
      setBusyProvider(null);
    }
  };

  const sourceLabel = (source: PublicProviderKeyStatus['source']) => {
    switch (source) {
      case 'DATABASE_VAULT':
        return 'Database Encrypted Vault (Primary)';
      case 'ENV_FALLBACK':
        return 'Server Environment Variable Fallback';
      case 'UNAVAILABLE':
        return 'Unavailable / Unconfigured';
    }
  };

  return (
    <div className="space-y-6" data-testid="super-admin-api-keys-section">
      {/* Header Banner */}
      <div className="gv-workflow-head p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-navy-900 dark:text-white flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-amber-600" />
            <span>Encrypted External API Key Vault</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            AES-256-GCM authenticated encryption at rest • Masked previews only (••••••••abcd) •
            Zero server restart required
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="px-3 py-1 text-xs font-bold rounded-full bg-navy-900 text-amber-400 border border-amber-500/30 flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5" />
            <span>Raw Keys Never Returned to Browser</span>
          </span>
          <button
            type="button"
            onClick={() => void loadStatuses()}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh Vault</span>
          </button>
        </div>
      </div>

      {banner && (
        <div
          role="alert"
          data-testid="api-keys-status-banner"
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

      {/* Provider Cards Grid */}
      <div className="gv-vault-list">
        {providers.map((p) => {
          const isBusy = busyProvider === p.provider;
          const inputVal = keyInputs[p.provider] ?? '';

          return (
            <div
              key={p.provider}
              data-testid={`api-key-card-${p.provider}`}
              className="gv-panel gv-vault-row overflow-hidden"
            >
              <div>
                {/* Card Header */}
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-slate-900 dark:text-white">
                        {p.displayName}
                      </span>
                      {p.priority !== null && (
                        <span className="px-2 py-0.5 text-[10px] font-bold font-mono rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300">
                          Priority #{p.priority}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                      ID: {p.provider}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <span
                      data-testid={`api-key-status-${p.provider}`}
                      className={`px-2.5 py-1 text-[10px] font-bold uppercase rounded-full border ${
                        p.configured && p.enabled
                          ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700'
                      }`}
                    >
                      {p.configured ? (p.enabled ? 'CONFIGURED' : 'DISABLED') : 'UNCONFIGURED'}
                    </span>
                  </div>
                </div>

                {/* Telemetry Grid */}
                <div className="p-5 space-y-4 text-xs">
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 bg-slate-50 dark:bg-slate-800/50 p-3.5 rounded-lg border border-slate-200/80 dark:border-slate-800">
                    <div>
                      <div className="text-[10px] uppercase font-semibold text-slate-400">
                        Active Key Source
                      </div>
                      <div
                        data-testid={`api-key-source-${p.provider}`}
                        className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5"
                      >
                        {sourceLabel(p.source)}
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] uppercase font-semibold text-slate-400">
                        Masked Key Preview
                      </div>
                      <div
                        data-testid={`api-key-masked-${p.provider}`}
                        className="font-mono font-bold text-navy-900 dark:text-amber-400 mt-0.5"
                      >
                        {p.maskedPreview ?? 'None Stored'}
                        {p.encryptionVersion !== null && (
                          <span className="ml-2 text-[10px] font-normal text-emerald-600 dark:text-emerald-400">
                            (AES-GCM v{p.encryptionVersion})
                          </span>
                        )}
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] uppercase font-semibold text-slate-400">
                        Connection Status
                      </div>
                      <div
                        data-testid={`api-key-conn-${p.provider}`}
                        className="font-mono font-semibold text-slate-700 dark:text-slate-300 mt-0.5"
                      >
                        {p.connectionStatus}
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] uppercase font-semibold text-slate-400">
                        Last Tested / Last Success
                      </div>
                      <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                        {p.lastTestedAt
                          ? `Tested: ${new Date(p.lastTestedAt).toISOString().slice(11, 19)} UTC`
                          : 'Untested'}
                        {p.lastSuccessfulAt && (
                          <div>
                            OK: {new Date(p.lastSuccessfulAt).toISOString().slice(11, 19)} UTC
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {p.lastError && (
                    <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-[11px] text-amber-800 dark:text-amber-300">
                      <strong>Last Error Summary:</strong> {p.lastError}
                    </div>
                  )}

                  {p.provider==='TWELVE_DATA' && <p className="text-xs leading-5">{p.keyCount??0} encrypted key(s). Paste up to 10 keys separated by commas. Saving replaces the list. The first key serves history; streaming symbols are distributed across keys. More keys do not increase the provider’s update frequency.</p>}
                  {p.provider==='GROQ' && <p className="text-xs leading-5">{p.keyCount??0} encrypted key(s). You may paste several keys separated by commas (up to 10): when one is rate-limited or rejected, the next one is used for the AI report. Saving replaces the list.</p>}
                  {/* Password-Masked Key Input */}
                  <div>
                    <label
                      htmlFor={`input-key-${p.provider}`}
                      className="block text-[11px] font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {p.provider==='TWELVE_DATA'?'Twelve Data keys (comma-separated, password-masked)':p.provider==='GROQ'?'Groq key(s) — one, or several comma-separated (password-masked)':'Add or Replace API Key (Password-Masked Input)'}
                    </label>
                    <div className="flex gap-2">
                      <input
                        id={`input-key-${p.provider}`}
                        data-testid={`input-api-key-${p.provider}`}
                        type="password"
                        value={inputVal}
                        onChange={(e) =>
                          setKeyInputs((prev) => ({ ...prev, [p.provider]: e.target.value }))
                        }
                        placeholder={p.provider==='TWELVE_DATA'?'key1, key2, key3':`Enter new ${p.provider} secret key...`}
                        autoComplete="new-password"
                        className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                      />
                      <button
                        type="button"
                        data-testid={`btn-save-api-key-${p.provider}`}
                        disabled={isBusy}
                        onClick={() => void handleSaveKey(p.provider)}
                        className="px-3.5 py-2 text-xs font-bold rounded-lg gv-primary transition disabled:opacity-50 flex items-center gap-1.5"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                        <span>Save Encrypted</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Action Footer */}
              <div className="px-5 py-3 bg-slate-50 dark:bg-slate-950/50 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="gv-vault-actions flex items-center gap-2">
                  <button
                    type="button"
                    data-testid={`btn-test-api-key-${p.provider}`}
                    disabled={isBusy}
                    onClick={() => void handleTestConnection(p.provider)}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 text-slate-800 dark:text-slate-200 flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Play className="h-3 w-3 text-emerald-600" />
                    <span>Test Connection</span>
                  </button>

                  <button
                    type="button"
                    data-testid={`btn-toggle-api-key-${p.provider}`}
                    disabled={isBusy}
                    onClick={() => void handleToggleEnabled(p.provider, !p.enabled)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border flex items-center gap-1.5 disabled:opacity-50 ${
                      p.enabled
                        ? 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
                        : 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300'
                    }`}
                  >
                    <Power className="h-3 w-3" />
                    <span>{p.enabled ? 'Disable Provider' : 'Enable Provider'}</span>
                  </button>
                </div>

                {p.maskedPreview && p.source === 'DATABASE_VAULT' && (
                  <button
                    type="button"
                    data-testid={`btn-delete-api-key-${p.provider}`}
                    disabled={isBusy}
                    onClick={() => void handleDeleteKey(p.provider)}
                    className="px-2.5 py-1.5 text-xs font-semibold rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center gap-1"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Remove Key</span>
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
