import { describe, expect, it } from 'vitest';
import { describeModels } from '@/lib/ai/panel';

describe('AI model picker: labelling a provider list', () => {
  it('OpenRouter: only ":free" or zero-priced ids are free, recommended ones come first', () => {
    const out = describeModels(['openai/gpt-5', 'meta-llama/llama-3.3-70b-instruct:free', 'acme/secret-model', 'qwen/qwen3-coder:free'], 'openrouter', new Set(['acme/secret-model']));
    expect(out[0]).toEqual({ id: 'meta-llama/llama-3.3-70b-instruct:free', cost: 'free', recommended: true });
    expect(out.find((m) => m.id === 'acme/secret-model')?.cost).toBe('free');
    expect(out.find((m) => m.id === 'openai/gpt-5')?.cost).toBe('paid');
    expect(out.at(-1)?.id).toBe('openai/gpt-5');
  });

  it('Groq: chat models are free tier; speech, guard and vision ids are left out', () => {
    const out = describeModels(['whisper-large-v3', 'openai/gpt-oss-120b', 'meta-llama/llama-guard-4-12b', 'qwen/qwen3.8-27b'], 'groq');
    expect(out.map((m) => m.id)).toEqual(['openai/gpt-oss-120b', 'qwen/qwen3.8-27b']);
    expect(out.every((m) => m.cost === 'free-tier')).toBe(true);
  });

  it('OpenAI and Claude are marked paid', () => {
    expect(describeModels(['gpt-5-mini'], 'openai')[0]).toMatchObject({ cost: 'paid', recommended: true });
    expect(describeModels(['claude-sonnet-5-5'], 'anthropic')[0]).toMatchObject({ cost: 'paid', recommended: true });
  });

  it('OpenCode: "-free" ids are free, the rest paid; Gemini "models/" prefix is removed; duplicates collapse', () => {
    const zen = describeModels(['deepseek-v4-flash-free', 'claude-opus-5'], 'opencode');
    expect(zen.map((m) => m.cost)).toEqual(['free', 'paid']);
    expect(describeModels(['models/gemini-3.6-flash', 'gemini-3.6-flash'], 'gemini').map((m) => m.id)).toEqual(['gemini-3.6-flash']);
  });
});
