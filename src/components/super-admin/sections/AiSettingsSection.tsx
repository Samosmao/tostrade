'use client';
import { NumericInput } from '@/components/ui/NumericInput';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Eye, EyeOff, KeyRound, Loader2, PlugZap } from 'lucide-react';

interface AIConfigData {
  aiEnabled: boolean;
  defaultModel: string;
  baseUrl: string;
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
  dailyRequestLimitPerUser: number;
  allowUserRoleAiAccess: boolean;
  errorHandlingMode: 'DETERMINISTIC_FALLBACK' | 'STRICT_ERROR';
  allowEnvKeyFallback: boolean;
}

interface KeyStatus {
  configured: boolean;
  source: string;
  maskedPreview: string | null;
  connectionStatus: string;
  lastTestedAt: string | null;
  lastError?: string | null;
}

interface Preset {
  id: string;
  label: string;
  baseUrl: string;
  models: readonly string[];
}

const CUSTOM = 'custom';

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4 py-3">
      <span>
        <span className="block text-sm text-ink">{label}</span>
        <span className="block text-xs text-mute">{hint}</span>
      </span>
      <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition ${checked ? 'bg-brand' : 'bg-line'}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition ${checked ? 'left-[22px]' : 'left-0.5'}`} />
      </button>
    </label>
  );
}

export function AiSettingsSection() {
  const [config, setConfig] = useState<AIConfigData | null>(null);
  const [keyStatus, setKeyStatus] = useState<KeyStatus | null>(null);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [usage, setUsage] = useState({ totalRequests: 0, requests24h: 0 });
  const [providerId, setProviderId] = useState<string>(CUSTOM);
  const [newKey, setNewKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState<null | 'save' | 'test'>(null);
  const [banner, setBanner] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/super-admin/ai-settings', { cache: 'no-store' });
    const json = (await res.json()) as {
      aiConfig?: AIConfigData;
      groqKeyStatus?: KeyStatus;
      providerPresets?: Preset[];
      usageMetrics?: { totalRequests: number; requests24h: number };
      error?: string;
    };
    if (!res.ok || !json.aiConfig) {
      setBanner({ ok: false, text: json.error ?? 'Could not load AI settings.' });
      return;
    }
    setConfig(json.aiConfig);
    setKeyStatus(json.groqKeyStatus ?? null);
    setPresets(json.providerPresets ?? []);
    if (json.usageMetrics) setUsage(json.usageMetrics);
    const match = (json.providerPresets ?? []).find((p) => p.baseUrl === json.aiConfig!.baseUrl);
    setProviderId(match?.id ?? CUSTOM);
  }, []);

  useEffect(() => {
    void load().catch(() => setBanner({ ok: false, text: 'Could not load AI settings.' }));
  }, [load]);

  const preset = useMemo(() => presets.find((p) => p.id === providerId), [presets, providerId]);

  const chooseProvider = (id: string) => {
    setProviderId(id);
    const p = presets.find((x) => x.id === id);
    if (p && config) setConfig({ ...config, baseUrl: p.baseUrl, defaultModel: p.models[0] ?? config.defaultModel });
  };

  const test = async (): Promise<boolean> => {
    setBusy('test');
    try {
      const res = await fetch('/api/super-admin/api-keys/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'GROQ' }),
      });
      const json = (await res.json()) as { testResult?: { success: boolean; message: string; latencyMs: number }; error?: string };
      const r = json.testResult;
      setBanner(r ? { ok: r.success, text: r.success ? `Connected in ${r.latencyMs} ms. The AI is ready.` : r.message } : { ok: false, text: json.error ?? 'Test failed.' });
      await load();
      return Boolean(r?.success);
    } catch {
      setBanner({ ok: false, text: 'Test request failed.' });
      return false;
    } finally {
      setBusy(null);
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!config) return;
    setBusy('save');
    setBanner(null);
    try {
      const res = await fetch('/api/super-admin/ai-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aiEnabled: config.aiEnabled,
          defaultModel: config.defaultModel.trim(),
          baseUrl: config.baseUrl.trim(),
          temperature: config.temperature,
          maxTokens: config.maxTokens,
          timeoutMs: config.timeoutMs,
          dailyRequestLimitPerUser: config.dailyRequestLimitPerUser,
          allowUserRoleAiAccess: config.allowUserRoleAiAccess,
          errorHandlingMode: config.errorHandlingMode,
          allowEnvKeyFallback: config.allowEnvKeyFallback,
          ...(newKey.trim() ? { newGroqApiKey: newKey.trim() } : {}),
        }),
      });
      const json = (await res.json()) as { error?: string; details?: { fieldErrors?: Record<string, string[]> } };
      if (!res.ok) {
        const field = json.details?.fieldErrors && Object.values(json.details.fieldErrors).flat()[0];
        setBanner({ ok: false, text: field ?? json.error ?? 'Save failed.' });
        return;
      }
      setNewKey('');
      setBusy(null);
      await load();
      // Saving always verifies the live connection, so a bad key is caught immediately.
      await test();
    } catch {
      setBanner({ ok: false, text: 'Save request failed.' });
    } finally {
      setBusy(null);
    }
  };

  if (!config) {
    return (
      <div className="flex items-center gap-2 text-sm text-mute">
        {banner ? <span className="text-down">{banner.text}</span> : (<><Loader2 className="h-4 w-4 animate-spin" /> Loading AI settings</>)}
      </div>
    );
  }

  const connected = keyStatus?.connectionStatus === 'CONNECTED';

  return (
    <form onSubmit={save} className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <div className="space-y-6">
        {banner && (
          <div role="status" className={`flex items-start gap-2 rounded-xl border px-4 py-3 text-sm ${banner.ok ? 'border-up/40 bg-up/10 text-up' : 'border-down/40 bg-down/10 text-down'}`}>
            {banner.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />}
            <span>{banner.text}</span>
          </div>
        )}

        <section className="gv-card p-5 sm:p-6">
          <h2 className="font-display text-base font-semibold">Provider</h2>
          <p className="mt-1 text-sm text-mute">Any OpenAI-compatible service works. Pick one or enter a custom endpoint.</p>
          <div className="mt-5 grid gap-2 sm:grid-cols-4">
            {[...presets, { id: CUSTOM, label: 'Custom', baseUrl: '', models: [] as string[] }].map((p) => (
              <button key={p.id} type="button" onClick={() => chooseProvider(p.id)} aria-pressed={providerId === p.id}
                className={`rounded-xl border px-3 py-3 text-left text-sm transition ${providerId === p.id ? 'border-brand/60 bg-brand/10 text-ink' : 'border-line bg-raised text-mute hover:text-ink'}`}>
                {p.label}
              </button>
            ))}
          </div>

          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="ai-base" className="gv-label">Base URL</label>
              <input id="ai-base" className="gv-input font-mono text-[13px]" value={config.baseUrl}
                onChange={(e) => { setConfig({ ...config, baseUrl: e.target.value }); setProviderId(CUSTOM); }}
                placeholder="https://api.example.com/v1" required />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="ai-model" className="gv-label">Model</label>
              <input id="ai-model" className="gv-input font-mono text-[13px]" list="ai-models" value={config.defaultModel}
                onChange={(e) => setConfig({ ...config, defaultModel: e.target.value })} required />
              <datalist id="ai-models">
                {(preset?.models ?? presets.flatMap((p) => p.models)).map((m) => <option key={m} value={m} />)}
              </datalist>
              {providerId === 'opencode' && (
                <p className="mt-1.5 text-xs text-warn">Free OpenCode models are time-limited and some only accept the OpenCode app. If the test fails with 403, choose a paid model or DeepSeek.</p>
              )}
            </div>
          </div>
        </section>

        <section className="gv-card p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-base font-semibold">API key</h2>
            {keyStatus?.configured ? (
              <span className={`gv-chip ${connected ? 'gv-chip-up' : 'gv-chip-mute'}`}>
                {connected ? 'Connected' : keyStatus.connectionStatus.replace(/_/g, ' ').toLowerCase()}
              </span>
            ) : (
              <span className="gv-chip gv-chip-down">Not set</span>
            )}
          </div>
          <p className="mt-1 text-sm text-mute">
            Stored encrypted (AES-256-GCM) in the database. Only the last 4 characters are ever shown.
            {keyStatus?.maskedPreview && <> Current key: <span className="font-mono text-ink">{keyStatus.maskedPreview}</span></>}
          </p>
          <div className="relative mt-4">
            <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
            <input id="ai-key" aria-label="New API key" className="gv-input pl-10 pr-11 font-mono text-[13px]" type={showKey ? 'text' : 'password'}
              autoComplete="off" spellCheck={false} value={newKey} onChange={(e) => setNewKey(e.target.value)}
              placeholder={keyStatus?.configured ? 'Paste a new key to replace the current one' : 'Paste your API key'} />
            <button type="button" onClick={() => setShowKey((v) => !v)} aria-label={showKey ? 'Hide key' : 'Show key'}
              className="absolute right-1.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-mute hover:text-ink">
              {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          {keyStatus?.lastError && !connected && <p className="mt-2 text-xs text-down">Last error: {keyStatus.lastError}</p>}
        </section>

        <section className="gv-card p-5 sm:p-6">
          <h2 className="font-display text-base font-semibold">Behaviour</h2>
          <div className="mt-2 divide-y divide-line">
            <Toggle checked={config.aiEnabled} onChange={(v) => setConfig({ ...config, aiEnabled: v })}
              label="AI analysis enabled" hint="When off, members get the rule-based analysis only." />
            <Toggle checked={config.allowUserRoleAiAccess} onChange={(v) => setConfig({ ...config, allowUserRoleAiAccess: v })}
              label="Members can run AI analysis" hint="Admins can always run it." />
            <Toggle checked={config.errorHandlingMode === 'DETERMINISTIC_FALLBACK'}
              onChange={(v) => setConfig({ ...config, errorHandlingMode: v ? 'DETERMINISTIC_FALLBACK' : 'STRICT_ERROR' })}
              label="Fall back when the AI fails" hint="Show the rule-based analysis instead of an error." />
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="ai-limit" className="gv-label">Requests per member per day</label>
              <NumericInput id="ai-limit" min={1} max={10000} inputMode="numeric" className="gv-input gv-num" value={config.dailyRequestLimitPerUser}
                onValueChange={(v) => setConfig({ ...config, dailyRequestLimitPerUser: v })} />
            </div>
            <div>
              <label htmlFor="ai-temp" className="gv-label">Temperature</label>
              <NumericInput id="ai-temp" step={0.05} min={0} max={1.5} className="gv-input gv-num" value={config.temperature}
                onValueChange={(v) => setConfig({ ...config, temperature: v })} />
            </div>
            <div>
              <label htmlFor="ai-timeout" className="gv-label">Timeout (seconds)</label>
              <NumericInput id="ai-timeout" min={3} max={60} inputMode="numeric" className="gv-input gv-num" value={Math.round(config.timeoutMs / 1000)}
                onValueChange={(v) => setConfig({ ...config, timeoutMs: v * 1000 })} />
            </div>
          </div>
        </section>
      </div>

      <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
        <div className="gv-card p-5">
          <p className="text-xs uppercase tracking-wider text-mute">Requests</p>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <div>
              <p className="gv-num font-display text-2xl font-semibold">{usage.requests24h}</p>
              <p className="text-xs text-mute">last 24 hours</p>
            </div>
            <div>
              <p className="gv-num font-display text-2xl font-semibold">{usage.totalRequests}</p>
              <p className="text-xs text-mute">all time</p>
            </div>
          </div>
        </div>
        <button type="submit" disabled={busy !== null} className="gv-btn gv-btn-primary w-full">
          {busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {busy === 'save' ? 'Saving…' : busy === 'test' ? 'Testing connection…' : 'Save and test'}
        </button>
        <button type="button" onClick={() => void test()} disabled={busy !== null || !keyStatus?.configured} className="gv-btn gv-btn-ghost w-full">
          <PlugZap className="h-4 w-4" /> Test saved key
        </button>
        <p className="text-xs leading-relaxed text-mute">
          The AI explains the market and must agree with the rule engine before a signal shows entry, stop loss and take profit. It never invents price levels.
        </p>
      </aside>
    </form>
  );
}
