import { NextRequest } from 'next/server';

const MAX_DEFAULT_BODY_BYTES = 256 * 1024; // 256 KB

/**
 * Strips script tags, event handlers, and control characters from user text inputs.
 */
export function sanitizeText(input: string, maxLength = 500): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLength);
}

/**
 * Parses request JSON safely while enforcing a strict payload byte size limit.
 */
export async function parseSafeJsonBody<T = unknown>(
  req: NextRequest,
  maxBytes: number = MAX_DEFAULT_BODY_BYTES
): Promise<{ ok: true; data: T } | { ok: false; error: string; status: number }> {
  const contentLength = req.headers.get('content-length');
  if (contentLength && Number(contentLength) > maxBytes) {
    return {
      ok: false,
      error: `Request payload exceeds maximum allowed size (${maxBytes} bytes).`,
      status: 413,
    };
  }

  try {
    const rawText = await req.text();
    if (rawText.length > maxBytes) {
      return {
        ok: false,
        error: `Request payload exceeds maximum allowed size (${maxBytes} bytes).`,
        status: 413,
      };
    }
    const parsed = JSON.parse(rawText) as T;
    return { ok: true, data: parsed };
  } catch {
    return {
      ok: false,
      error: 'Malformed JSON request body.',
      status: 400,
    };
  }
}

/**
 * Verifies same-origin or allowed host for state-changing POST/PUT/DELETE requests (CSRF defense).
 */
export function verifySameOriginCsrf(req: NextRequest): boolean {
  const origin = req.headers.get('origin');
  const host = req.headers.get('host');
  if (!origin || !host) {
    // Allow non-browser test clients or same-origin requests without Origin header
    return true;
  }
  try {
    const originUrl = new URL(origin);
    return originUrl.host === host;
  } catch {
    return false;
  }
}

/**
 * Redacts potential API keys, bearer tokens, or passwords before logging.
 */
export function redactSecrets(message: string): string {
  return message
    .replace(/(apikey|api_key|token|password|secret|authorization)=([^&\s]+)/gi, '$1=[REDACTED]')
    .replace(/gsk_[a-zA-Z0-9]{16,}/g, 'gsk_[REDACTED]')
    .replace(/Bearer\s+[a-zA-Z0-9._-]+/gi, 'Bearer [REDACTED]');
}

export function safeLog(level: 'info' | 'warn' | 'error', context: string, message: string): void {
  const safeMsg = redactSecrets(message);
  const ts = new Date().toISOString();
  if (level === 'error') {
    console.error(`[${ts}] [ERROR] [${context}] ${safeMsg}`);
  } else if (level === 'warn') {
    console.warn(`[${ts}] [WARN] [${context}] ${safeMsg}`);
  } else {
    console.info(`[${ts}] [INFO] [${context}] ${safeMsg}`);
  }
}
