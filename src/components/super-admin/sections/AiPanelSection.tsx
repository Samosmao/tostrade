'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, ExternalLink, KeyRound, ListFilter, Loader2, Trash2 } from 'lucide-react';

interface Member {
  slot: number;
  configured: boolean;
  label: string;
  baseUrl: string;
  modelId: string;
  enabled: boolean;
  hasKey: boolean;
  keyCount?: number;
  keyPreview: string | null;
  status: string;
  lastError: string | null;
}
interface Preset { id: string; label: string; baseUrl: string; modelId: string }
interface ListedModel { id: string; cost: 'free' | 'free-tier' | 'paid'; recommended: boolean }

// Each slot comes pre-set to a different free provider, so the admin only pastes a key.
const SLOT_DEFAULT: Record<number, string> = { 1: 'groq', 2: 'gemini', 3: 'nvidia' };
const KEY_PAGE: Record<string, string> = {
  groq: 'https://console.groq.com/keys',
  gemini: 'https://aistudio.google.com/apikey',
  nvidia: 'https://build.nvidia.com',
  zai: 'https://z.ai',
  openrouter: 'https://openrouter.ai/keys',
  mistral: 'https://console.mistral.ai',
  cerebras: 'https://cloud.cerebras.ai',
  opencode: 'https://opencode.ai/zen',
  deepseek: 'https://platform.deepseek.com',
  openai: 'https://platform.openai.com/api-keys',
  anthropic: 'https://console.anthropic.com/settings/keys',
};
const COST_NAME: Record<ListedModel['cost'], string> = { free: 'free', 'free-tier': 'free tier', paid: 'paid' };
/** The picker's first choice: the server tries the provider's best models and keeps the first that answers. */
const AUTO = '';

function SlotCard({ member, presets, onChanged }: { member: Member; presets: Preset[]; onChanged: (members: Member[]) => void }) {
  const current = presets.find((p) => p.baseUrl === member.baseUrl)?.id;
  const [presetId, setPresetId] = useState(current ?? SLOT_DEFAULT[member.slot] ?? 'groq');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState<null | 'save' | 'remove' | 'models'>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [models, setModels] = useState<ListedModel[] | null>(null);
  const [freeOnly, setFreeOnly] = useState(true);
  const preset = presets.find((p) => p.id === presetId);
  const providerChanged = member.configured && current !== presetId;
  const savedModel = member.configured && !providerChanged ? member.modelId : AUTO;
  const [modelId, setModelId] = useState(savedModel);

  const loadModels = useCallback(async (pastedKey: string, quiet = false) => {
    setBusy('models');
    if (!quiet) setNote(null);
    try {
      const res = await fetch('/api/super-admin/ai-panel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'models', slot: member.slot, preset: presetId, ...(pastedKey ? { newKey: pastedKey } : {}) }) });
      const json = (await res.json().catch(() => null)) as { models?: ListedModel[]; error?: string } | null;
      if (!res.ok || !json?.models) { if (!quiet) setNote({ ok: false, text: json?.error ?? 'Could not load the models.' }); return; }
      setModels(json.models);
      // With no free model on offer there is nothing to hide.
      if (!json.models.some((m) => m.cost !== 'paid')) setFreeOnly(false);
    } catch {
      if (!quiet) setNote({ ok: false, text: 'Could not load the models.' });
    } finally {
      setBusy(null);
    }
  }, [member.slot, presetId]);

  // A saved key: show its models straight away. A new provider or a new key: the admin taps "Show models".
  useEffect(() => { if (member.hasKey && current === presetId) void loadModels('', true); }, [member.hasKey, current, presetId, loadModels]);

  const post = async (payload: Record<string, unknown>, kind: 'save' | 'remove') => {
    setBusy(kind);
    setNote(null);
    try {
      const res = await fetch('/api/super-admin/ai-panel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const json = (await res.json()) as { members?: Member[]; test?: { ok: boolean; message: string } | null; error?: string };
      if (!res.ok || !json.members) { setNote({ ok: false, text: json.error ?? 'Request failed.' }); return; }
      setKey('');
      onChanged(json.members);
      const saved = json.members.find((m) => m.slot === member.slot);
      if (saved?.configured) setModelId(saved.modelId);
      if (json.test) setNote({ ok: json.test.ok, text: json.test.ok ? `Working. ${json.test.message}` : json.test.message });
    } catch {
      setNote({ ok: false, text: 'Request failed.' });
    } finally {
      setBusy(null);
    }
  };

  const shown = useMemo(() => {
    const list = (models ?? []).filter((m) => !freeOnly || m.cost !== 'paid');
    // The saved model stays selectable even when the filter or the provider's list no longer includes it.
    const extra = modelId !== AUTO && !list.some((m) => m.id === modelId) ? [{ id: modelId, cost: (models?.find((m) => m.id === modelId)?.cost ?? 'paid') as ListedModel['cost'], recommended: false }] : [];
    return { recommended: list.filter((m) => m.recommended), others: [...extra, ...list.filter((m) => !m.recommended)] };
  }, [models, freeOnly, modelId]);

  const connected = member.configured && member.status === 'CONNECTED';
  const chip = !member.configured ? ['Add key', 'gv-chip-mute'] : connected ? ['Working', 'gv-chip-up'] : member.status === 'FAILED' ? ['Failed', 'gv-chip-down'] : ['Not tested', 'gv-chip-mute'];
  const hasUsableKey = Boolean(key.trim()) || (member.hasKey && !providerChanged);
  const modelChanged = modelId !== savedModel;
  const freeCount = models?.filter((m) => m.cost !== 'paid').length ?? 0;
  const option = (m: ListedModel) => <option key={m.id} value={m.id}>{m.id} · {COST_NAME[m.cost]}</option>;

  return (
    <form className="gv-card flex flex-col gap-3 p-5"
      onSubmit={(e) => { e.preventDefault(); void post({ action: 'save', slot: member.slot, preset: presetId, enabled: true, ...(key.trim() ? { newKey: key.trim() } : {}), ...(modelId !== AUTO ? { modelId } : {}) }, 'save'); }}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-mute">Model {member.slot}</p>
        <span className={`gv-chip ${chip[1]}`}>{chip[0]}</span>
      </div>

      <div>
        <label htmlFor={`ai-provider-${member.slot}`} className="gv-label">1. Provider</label>
        <select id={`ai-provider-${member.slot}`} className="gv-input h-11 w-full" value={presetId}
          onChange={(e) => { setPresetId(e.target.value); setModels(null); setModelId(AUTO); setNote(null); }}>
          {presets.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
      </div>

      <div>
        <div className="flex items-center justify-between">
          <label htmlFor={`ai-key-${member.slot}`} className="gv-label">2. API key</label>
          {KEY_PAGE[presetId] && (
            <a href={KEY_PAGE[presetId]} target="_blank" rel="noopener noreferrer" className="mb-1.5 inline-flex items-center gap-1 text-xs text-brand hover:underline">
              Get a key <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
        <div className="relative">
          <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
          <input id={`ai-key-${member.slot}`} className="gv-input h-11 w-full pl-10 font-mono text-[12px]" type="password" autoComplete="off" spellCheck={false}
            value={key} onChange={(e) => setKey(e.target.value)}
            placeholder={member.hasKey && !providerChanged ? `Saved ${member.keyPreview ?? ''} · paste to replace` : 'Paste the key here'} />
        </div>
        <p className="mt-1.5 text-[11px] leading-4 text-mute">Up to 10 keys separated by commas: when one hits its limit the next one answers.</p>
      </div>

      <div>
        <div className="flex items-center justify-between">
          <label htmlFor={`ai-model-${member.slot}`} className="gv-label">3. Model</label>
          {models && freeCount > 0 && freeCount < models.length && (
            <button type="button" onClick={() => setFreeOnly((v) => !v)} aria-pressed={freeOnly} className={`mb-1.5 inline-flex items-center gap-1 text-xs ${freeOnly ? 'text-brand' : 'text-mute hover:text-ink'}`}>
              <ListFilter className="h-3 w-3" /> {freeOnly ? 'Free only' : 'All models'}
            </button>
          )}
        </div>
        {models ? (
          <select id={`ai-model-${member.slot}`} className="gv-input h-11 w-full font-mono text-[12px]" value={modelId} onChange={(e) => setModelId(e.target.value)}>
            <option value={AUTO}>Automatic: the best one that answers</option>
            {shown.recommended.length > 0 && <optgroup label="Recommended for signals">{shown.recommended.map(option)}</optgroup>}
            {shown.others.length > 0 && <optgroup label={freeOnly ? 'Other free models' : 'Other models'}>{shown.others.map(option)}</optgroup>}
          </select>
        ) : (
          <button type="button" disabled={busy !== null || !hasUsableKey} onClick={() => void loadModels(key.trim())} className="gv-btn gv-btn-ghost h-11 w-full text-[13px]">
            {busy === 'models' ? <Loader2 className="h-4 w-4 animate-spin" /> : <ListFilter className="h-4 w-4" />}
            {busy === 'models' ? 'Asking the provider…' : hasUsableKey ? 'Show models for this key' : 'Paste a key to see its models'}
          </button>
        )}
        {models && modelId !== AUTO && !models.find((m) => m.id === modelId)?.recommended && (
          <p className="mt-1.5 flex items-start gap-1.5 text-[11px] leading-4 text-warn"><AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />Not one of the recommended models. A vote must come back within 20 seconds; large "thinking" models are often too slow. Save and test will tell you.</p>
        )}
        {models && <p className="mt-1.5 text-[11px] leading-4 text-mute">{models.length} models for this key, {freeCount} without charge. {member.configured && !providerChanged && <>In use: <span className="font-mono text-ink">{member.modelId}</span></>}</p>}
      </div>

      {note && (
        <p role="status" className={`flex items-start gap-1.5 text-xs ${note.ok ? 'text-up' : 'text-down'}`}>
          {note.ok ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />}<span className="min-w-0 break-words">{note.text}</span>
        </p>
      )}
      {!note && member.configured && member.status === 'FAILED' && member.lastError && <p className="break-words text-xs text-down">{member.lastError}</p>}

      <div className="mt-auto flex gap-2 pt-1">
        <button type="submit" disabled={busy !== null || !hasUsableKey} className="gv-btn gv-btn-primary h-11 flex-1 text-[13px]">
          {busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {busy === 'save' ? 'Checking…' : key.trim() || modelChanged || providerChanged ? 'Save and test' : 'Test again'}
        </button>
        {member.configured && (
          <button type="button" disabled={busy !== null} onClick={() => void post({ action: 'remove', slot: member.slot }, 'remove')} className="gv-btn gv-btn-ghost h-11 px-3 text-mute" aria-label="Remove" title="Remove">
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </div>
    </form>
  );
}

export function AiPanelSection() {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/super-admin/ai-panel', { cache: 'no-store' });
      const json = (await res.json()) as { members?: Member[]; presets?: Preset[]; error?: string };
      if (!res.ok || !json.members) { setError(json.error ?? 'Could not load the AI panel.'); return; }
      setMembers(json.members);
      setPresets(json.presets ?? []);
    } catch {
      setError('Could not load the AI panel.');
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const ready = members?.filter((m) => m.enabled && m.status === 'CONNECTED').length ?? 0;

  return (
    <section>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-mute">Three models vote on every setup. Pick a provider, paste its key, choose a model, save. A BUY or SELL is shown only when at least 2 agree.</p>
        {members && <span className={`gv-chip ${ready >= 2 ? 'gv-chip-up' : 'gv-chip-mute'}`}>{ready >= 2 ? `Ready · ${ready} working` : `${ready} of 2 needed`}</span>}
      </div>
      {error && <p className="text-sm text-down">{error}</p>}
      {!members && !error && <p className="flex items-center gap-2 text-sm text-mute"><Loader2 className="h-4 w-4 animate-spin" /> Loading</p>}
      {members && presets.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-3">
          {members.map((m) => <SlotCard key={`${m.slot}-${m.configured}-${m.baseUrl}`} member={m} presets={presets} onChanged={setMembers} />)}
        </div>
      )}
    </section>
  );
}
