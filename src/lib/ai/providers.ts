/** OpenAI-compatible endpoints selectable in /admin. The key itself lives encrypted in the vault. */
export const AI_PROVIDER_PRESETS = [
  { id: 'groq', label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', models: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'] },
  { id: 'opencode', label: 'OpenCode Zen', baseUrl: 'https://opencode.ai/zen/v1', models: ['deepseek-v4-flash-free', 'deepseek-v4-flash', 'deepseek-v4-pro'] },
  { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', models: ['deepseek-chat', 'deepseek-reasoner'] },
] as const;
