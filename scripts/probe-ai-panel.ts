/**
 * Probe every AI panel member with the real keys: which models answer, how fast, and what they say.
 *
 *   set -a; . /etc/goldvision-ai/goldvision-ai.env; set +a
 *   npx -y tsx scripts/probe-ai-panel.ts            # test current model + up to 4 candidates per slot
 *   npx -y tsx scripts/probe-ai-panel.ts --apply    # also switch each slot to the fastest model that voted
 *
 * Read-only unless --apply. Keys are never printed.
 */
import { prisma } from '@/lib/db/prisma';
import { candidateModelIds, loadPanelMembers, PANEL_PRESETS } from '@/lib/ai/panel';
import { chatCompletionsUrl, extractJsonObject } from '@/lib/ai/groqService';

const APPLY = process.argv.includes('--apply');
const TIMEOUT = 25_000;
const SNAPSHOT = { test: true, latestPrice: 3531.1, timeframe: 'M15', instruction: 'Connection test. Vote WAIT with reason "ok" in both languages.' };
const SYSTEM = 'You are one analyst on a gold review panel. Reply ONLY with JSON {"vote":"BUY"|"SELL"|"WAIT","confidence":0-100,"reason":{"en":"...","km":"..."}}';

async function vote(baseUrl: string, key: string, model: string) {
  const t0 = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
  const isGemini = /generativelanguage/.test(baseUrl);
  try {
    const send = (fmt: boolean, effort = isGemini) => fetch(chatCompletionsUrl(baseUrl), {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, signal: ctrl.signal,
      body: JSON.stringify({ model, temperature: 0.2, max_tokens: 400, ...(fmt ? { response_format: { type: 'json_object' } } : {}), ...(effort ? { reasoning_effort: 'minimal' } : {}),
        messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: JSON.stringify(SNAPSHOT) }] }),
    });
    let res = await send(true);
    if (res.status === 400) res = await send(false);
    if (res.status === 400 && isGemini) res = await send(false, false);
    const ms = Date.now() - t0;
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      let msg = txt; try { const j = JSON.parse(txt); const e = Array.isArray(j) ? j[0]?.error : j.error; msg = String(e?.message ?? e ?? txt); } catch { /* raw */ }
      return { ok: false, ms, note: `HTTP ${res.status} ${msg.replace(/\s+/g, ' ').slice(0, 110)}` };
    }
    const body = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const content = body.choices?.[0]?.message?.content ?? '';
    try { const j = extractJsonObject(content) as { vote?: string }; return { ok: !!j.vote, ms, note: `vote ${j.vote}` }; }
    catch { return { ok: false, ms, note: `unparseable: ${content.slice(0, 60)}` }; }
  } catch (e) {
    return { ok: false, ms: Date.now() - t0, note: e instanceof Error && e.name === 'AbortError' ? 'timeout' : String(e).slice(0, 80) };
  } finally { clearTimeout(timer); }
}

(async () => {
  const members = await loadPanelMembers();
  const rows = await prisma.aiPanelMember.findMany({ orderBy: { slot: 'asc' } });
  console.log(`${members.length} enabled member(s) with a key`);
  for (const m of members) {
    const row = rows.find((r) => r.slot === m.slot);
    const preset = PANEL_PRESETS.find((p) => p.baseUrl === m.baseUrl);
    const candidates = await candidateModelIds(m.baseUrl, m.key, preset?.id ?? '', m.modelId);
    const list = [m.modelId, ...candidates.filter((c) => c !== m.modelId)].slice(0, 5);
    console.log(`\n== slot ${m.slot} ${m.label} (${m.baseUrl}) current=${m.modelId} status=${row?.lastTestStatus}`);
    const results: { model: string; ok: boolean; ms: number; note: string }[] = [];
    for (const model of list) {
      // Every key, so a dead second key shows up here and not during a vote.
      for (const [i, key] of m.keys.entries()) {
        const r = await vote(m.baseUrl, key, model);
        if (i === 0) results.push({ model, ...r });
        console.log(`  ${r.ok ? '✅' : '❌'} ${model.padEnd(36)} ${m.keys.length > 1 ? `key ${i + 1}/${m.keys.length}` : '       '} ${String(r.ms).padStart(6)} ms  ${r.note}`);
      }
    }
    const best = results.filter((r) => r.ok).sort((a, b) => a.ms - b.ms)[0];
    if (APPLY && best && best.model !== m.modelId) {
      await prisma.aiPanelMember.update({ where: { slot: m.slot }, data: { modelId: best.model, lastTestStatus: 'CONNECTED', lastError: null } });
      console.log(`  → switched slot ${m.slot} to ${best.model}`);
    } else if (APPLY && best) {
      await prisma.aiPanelMember.update({ where: { slot: m.slot }, data: { lastTestStatus: 'CONNECTED', lastError: null } });
    } else if (APPLY && !best) {
      await prisma.aiPanelMember.update({ where: { slot: m.slot }, data: { lastTestStatus: 'FAILED', lastError: results[0]?.note ?? 'no model answered' } });
    }
  }
  const cfg = await prisma.aIConfiguration.findUnique({ where: { id: 'default' } });
  console.log(`\nreport model: ${cfg?.modelId} @ ${cfg?.baseUrl} (key: GROQ vault secret)`);
  await prisma.$disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
