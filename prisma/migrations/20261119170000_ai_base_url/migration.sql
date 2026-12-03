-- OpenAI-compatible AI provider endpoint (Groq, OpenCode Zen, DeepSeek, ...)
ALTER TABLE "AIConfiguration" ADD COLUMN "baseUrl" TEXT NOT NULL DEFAULT 'https://api.groq.com/openai/v1';
