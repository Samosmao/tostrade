import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db/prisma';
import { writeAuditLog } from '@/lib/security/audit';
import { requirePermission } from '@/lib/security/auth';
import { decryptSecret, encryptSecret, formatMaskedKeyPreview } from '@/lib/security/encryption';
import { getClientIp } from '@/lib/security/rateLimit';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';
import { PANEL_PRESETS, PANEL_SLOTS, isSafeBaseUrl, candidateModelIds, listProviderModels, normalisePanelKeys, testPanelMember } from '@/lib/ai/panel';
import { describeKeys } from '@/lib/ai/keyPool';

const SlotSchema = z.union([z.literal(1), z.literal(2), z.literal(3)]);
const PresetSchema = z.enum(['groq', 'gemini', 'nvidia', 'zai', 'openrouter', 'mistral', 'cerebras', 'opencode', 'deepseek', 'openai', 'anthropic']);
const SaveSchema = z.object({
  action: z.literal('save'),
  slot: SlotSchema,
  preset: PresetSchema.optional(),
  label: z.string().trim().min(1).max(40).optional(),
  baseUrl: z.string().trim().max(200).refine(isSafeBaseUrl, 'Base URL must be a public https:// endpoint.').optional(),
  modelId: z.string().trim().max(120).optional(),
  enabled: z.boolean().default(true),
  /** One key, or several separated by commas / new lines (up to 10): the next key is used when one is rate-limited. */
  newKey: z.string().trim().min(4).max(6000).optional(),
});
const ActionSchema = z.discriminatedUnion('action', [
  SaveSchema,
  z.object({ action: z.literal('test'), slot: SlotSchema }),
  z.object({ action: z.literal('remove'), slot: SlotSchema }),
  /** List the models a key can use: the pasted key, or the saved one when the provider is unchanged. Changes nothing. */
  z.object({ action: z.literal('models'), slot: SlotSchema, preset: PresetSchema, newKey: z.string().trim().min(4).max(6000).optional() }),
]);

async function list() {
  const rows = await prisma.aiPanelMember.findMany({ orderBy: { slot: 'asc' } });
  // Never return the key or its ciphertext.
  return PANEL_SLOTS.map((slot) => {
    const r = rows.find((x) => x.slot === slot);
    if (!r) return { slot, configured: false, label: '', baseUrl: '', modelId: '', enabled: false, hasKey: false, keyCount: 0, keyPreview: null, status: 'EMPTY', lastError: null };
    // The count comes from the stored list; the keys themselves never leave the server.
    let keyCount = 0;
    if (r.encryptedKey) { try { keyCount = decryptSecret(r.encryptedKey).split(',').filter((k) => k.trim().length >= 4).length; } catch { keyCount = 1; } }
    const preview = r.encryptedKey ? formatMaskedKeyPreview(r.lastFour) : null;
    return { slot, configured: true, label: r.label, baseUrl: r.baseUrl, modelId: r.modelId, enabled: r.enabled, hasKey: Boolean(r.encryptedKey), keyCount, keyPreview: keyCount > 1 ? `${keyCount} keys · ${preview ?? ''}` : preview, status: r.lastTestStatus, lastError: r.lastError };
  });
}

export const maxDuration = 120;

export async function GET(req: NextRequest) {
  const auth = await requirePermission(req, 'MANAGE_AI_SETTINGS');
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  return NextResponse.json({ members: await list(), presets: PANEL_PRESETS });
}

export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) return NextResponse.json({ error: 'CSRF origin check failed.' }, { status: 403 });
  const auth = await requirePermission(req, 'MANAGE_AI_SETTINGS');
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const body = await parseSafeJsonBody(req, 16384);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
  const parsed = ActionSchema.safeParse(body.data);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return NextResponse.json({ error: first?.message ?? 'Invalid request.' }, { status: 400 });
  }
  const input = parsed.data;
  const actor = auth.actor.user;
  let test: Awaited<ReturnType<typeof testPanelMember>> | null = null;

  if (input.action === 'models') {
    const preset = PANEL_PRESETS.find((p) => p.id === input.preset);
    if (!preset) return NextResponse.json({ error: 'Choose a provider.' }, { status: 400 });
    let key = '';
    if (input.newKey) {
      try { key = normalisePanelKeys(input.newKey)[0] ?? ''; } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'Invalid key.' }, { status: 400 }); }
    } else {
      const existing = await prisma.aiPanelMember.findUnique({ where: { slot: input.slot } });
      if (existing?.encryptedKey && existing.baseUrl === preset.baseUrl) {
        try { key = decryptSecret(existing.encryptedKey).split(',')[0]?.trim() ?? ''; } catch { key = ''; }
      }
    }
    if (!key) return NextResponse.json({ error: 'Paste a key first.' }, { status: 400 });
    try {
      return NextResponse.json({ models: await listProviderModels(preset.baseUrl, key, preset.id) });
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error && e.name !== 'TimeoutError' ? e.message.slice(0, 160) : 'The provider took too long to answer.' }, { status: 502 });
    }
  }

  if (input.action === 'save') {
    const existing = await prisma.aiPanelMember.findUnique({ where: { slot: input.slot } });
    if (!existing && !input.newKey) return NextResponse.json({ error: 'Paste an API key for this model.' }, { status: 400 });
    const preset = PANEL_PRESETS.find((p) => p.id === input.preset);
    const label = input.label ?? preset?.label ?? existing?.label;
    const baseUrl = (input.baseUrl ?? preset?.baseUrl ?? existing?.baseUrl)?.replace(/\/+$/, '');
    if (!label || !baseUrl) return NextResponse.json({ error: 'Choose a provider.' }, { status: 400 });
    if (existing && !input.newKey && existing.baseUrl !== baseUrl) return NextResponse.json({ error: 'Paste a key for the new provider.' }, { status: 400 });
    // One key or several: validated, de-duplicated, stored joined by commas inside one ciphertext.
    let keys: string[] = [];
    if (input.newKey) {
      try { keys = normalisePanelKeys(input.newKey); } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'Invalid key list.' }, { status: 400 }); }
    } else if (existing?.encryptedKey) {
      try { keys = decryptSecret(existing.encryptedKey).split(',').map((k) => k.trim()).filter((k) => k.length >= 4); } catch { keys = []; }
    }
    const key = keys[0] ?? '';
    // No model typed: ask the provider what this key can use and pick one.
    const fallbackModel = preset?.modelId ?? existing?.modelId ?? '';
    const candidates = input.modelId ? [input.modelId] : key ? await candidateModelIds(baseUrl, key, input.preset ?? '', fallbackModel) : [fallbackModel];
    if (!candidates[0]) return NextResponse.json({ error: 'Enter a model ID.' }, { status: 400 });
    const keyData = input.newKey ? { encryptedKey: encryptSecret(keys.join(',')).encryptedValue, lastFour: keys[0].slice(-4), lastTestStatus: 'UNTESTED', lastError: null } : {};
    const data = { label, baseUrl, modelId: candidates[0], enabled: input.enabled, ...keyData };
    await prisma.aiPanelMember.upsert({ where: { slot: input.slot }, update: data, create: { slot: input.slot, ...data } });
    // A listed model can still be closed to this account: keep the first one that actually answers.
    const startedAt = Date.now();
    for (const modelId of candidates) {
      if (modelId !== candidates[0]) await prisma.aiPanelMember.update({ where: { slot: input.slot }, data: { modelId } });
      test = await testPanelMember(input.slot);
      // A rate limit on a free model usually comes from that model's own upstream pool, so the next model is still worth trying.
      if (test.ok || /Key rejected/.test(test.message) || Date.now() - startedAt > 30000) break;
    }
  } else if (input.action === 'test') {
    test = await testPanelMember(input.slot);
  } else {
    await prisma.aiPanelMember.deleteMany({ where: { slot: input.slot } });
  }

  await writeAuditLog({
    actorId: actor.id, actorEmail: actor.email, actorRole: actor.role,
    action: 'AI_SETTINGS_UPDATED', targetType: 'AI_CONFIGURATION', targetId: `panel-${input.slot}`, ipAddress: getClientIp(req),
    metadata: { panelAction: input.action, slot: input.slot, ...(input.action === 'save' ? { preset: input.preset, enabled: input.enabled, keyChanged: Boolean(input.newKey), ...(input.newKey ? { keys: describeKeys(normalisePanelKeys(input.newKey)).replace(/…\S+/, '…') } : {}) } : {}), ...(test ? { testOk: test.ok } : {}) },
  });
  return NextResponse.json({ members: await list(), test });
}
