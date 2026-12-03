import { NextRequest, NextResponse } from 'next/server';
import { getServerEnv } from '@/lib/env';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';

export async function GET(req: NextRequest) {
  const session = await getAuthenticatedDatabaseActor(req);
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const env = getServerEnv();
  const hasKey = Boolean(env.GROQ_API_KEY && env.GROQ_API_KEY.trim().length > 5);
  const testConnect = new URL(req.url).searchParams.get('test') === 'true';

  if (!hasKey) {
    return NextResponse.json(
      {
        configured: false,
        connected: false,
        model: env.GROQ_MODEL,
        mode: 'DETERMINISTIC_BILINGUAL_SYNTHESIS',
        message:
          'GROQ_API_KEY is not configured in server environment. Using deterministic bilingual analytical engine.',
      },
      { status: 200 }
    );
  }

  if (!testConnect) {
    return NextResponse.json(
      {
        configured: true,
        connected: true,
        model: env.GROQ_MODEL,
        mode: 'LIVE_GROQ_API',
        message: 'Groq API key is configured server-side.',
      },
      { status: 200 }
    );
  }

  // Perform a lightweight models endpoint check
  try {
    const res = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { Authorization: `Bearer ${env.GROQ_API_KEY.trim()}` },
      cache: 'no-store',
    });
    if (!res.ok) {
      return NextResponse.json(
        {
          configured: true,
          connected: false,
          model: env.GROQ_MODEL,
          mode: 'FALLBACK_ON_ERROR',
          message: `Groq connectivity check returned HTTP ${res.status}.`,
        },
        { status: 200 }
      );
    }
    return NextResponse.json(
      {
        configured: true,
        connected: true,
        model: env.GROQ_MODEL,
        mode: 'LIVE_GROQ_API',
        message: 'Groq API connection verified successfully.',
      },
      { status: 200 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        configured: true,
        connected: false,
        model: env.GROQ_MODEL,
        mode: 'FALLBACK_ON_ERROR',
        message: err instanceof Error ? err.message : 'Groq connectivity test failed.',
      },
      { status: 200 }
    );
  }
}
