import { resolveProviderCredential } from '@/lib/security/secretVault';
import { BUILTIN_STRATEGY_PRESETS } from '@/lib/strategies/presets';
import { StrategyConfigSchema, type StrategyConfig } from '@/types/strategy';

export async function generateStrategyFromPrompt(params: {
  prompt: string;
  preferredTimeframe?: 'M1' | 'M5' | 'M15' | 'H1' | 'H4';
}): Promise<{ strategy: StrategyConfig; usedGroq: boolean; explanation: string }> {
  const { prompt, preferredTimeframe = 'M15' } = params;
  const basePreset = BUILTIN_STRATEGY_PRESETS[0]!;
  const fallback: StrategyConfig = StrategyConfigSchema.parse({
    ...basePreset,
    id: `custom-${Date.now()}`,
    presetId: 'CUSTOM',
    name: `AI XAUUSD ${preferredTimeframe} Strategy`,
    description: prompt.slice(0, 240),
    isBuiltIn: false,
    activeTimeframe: preferredTimeframe,
  });

  try {
    const cred = await resolveProviderCredential('GROQ');
    if (!cred.enabled || !cred.apiKey) {
      return {
        strategy: fallback,
        usedGroq: false,
        explanation: 'Generated using deterministic XAUUSD template (Groq API key not configured).',
      };
    }

    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cred.apiKey}`,
      },
      body: JSON.stringify({
        model: 'llama-3.3-70b-versatile',
        temperature: 0.15,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'Convert the user XAUUSD trading idea into a JSON object matching StrategyConfig (name, description, activeTimeframe in M1/M5/M15/H1/H4, minRiskReward >= 1.2, stopLossAtrMultiplier, tp1AtrMultiplier, tp2AtrMultiplier, tp3AtrMultiplier). Never claim guaranteed profits.',
          },
          { role: 'user', content: prompt },
        ],
      }),
      signal: AbortSignal.timeout(10000),
      cache: 'no-store',
    });

    if (!res.ok) throw new Error(`Groq HTTP ${res.status}`);
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const raw = data.choices?.[0]?.message?.content;
    if (!raw) throw new Error('Empty Groq response');

    const candidate = JSON.parse(raw) as Partial<StrategyConfig>;
    const merged = StrategyConfigSchema.parse({
      ...fallback,
      name: typeof candidate.name === 'string' && candidate.name.length >= 2 ? candidate.name : fallback.name,
      description:
        typeof candidate.description === 'string' && candidate.description.length >= 5
          ? candidate.description
          : fallback.description,
      minRiskReward:
        typeof candidate.minRiskReward === 'number' && candidate.minRiskReward >= 1.2
          ? Math.min(5, candidate.minRiskReward)
          : fallback.minRiskReward,
    });

    return {
      strategy: merged,
      usedGroq: true,
      explanation: `Compiled XAUUSD strategy "${merged.name}" via Groq and validated against StrategyConfigSchema.`,
    };
  } catch {
    return {
      strategy: fallback,
      usedGroq: false,
      explanation: 'Compiled using deterministic XAUUSD fallback after Groq error.',
    };
  }
}
