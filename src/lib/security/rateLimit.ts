import { NextRequest } from 'next/server';

export interface RateLimitConfig {
  windowMs: number;
  maxRequests: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
  retryAfterSeconds: number;
}

interface BucketEntry {
  timestamps: number[];
}

const buckets = new Map<string, BucketEntry>();

export const RATE_LIMIT_PROFILES: Record<string, RateLimitConfig> = {
  AUTH_LOGIN: { windowMs: 60_000, maxRequests: 10 },
  AI_ANALYSIS: { windowMs: 60_000, maxRequests: 12 },
  MARKET_DATA: { windowMs: 60_000, maxRequests: 120 },
  SIGNAL_EVAL: { windowMs: 60_000, maxRequests: 60 },
};

export function getClientIp(req: NextRequest): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0]?.trim() || '127.0.0.1';
  }
  return req.headers.get('x-real-ip') || '127.0.0.1';
}

export function checkRateLimit(
  identifier: string,
  profileKey: keyof typeof RATE_LIMIT_PROFILES
): RateLimitResult {
  const config = RATE_LIMIT_PROFILES[profileKey] ?? { windowMs: 60_000, maxRequests: 60 };
  const now = Date.now();
  const windowStart = now - config.windowMs;
  const key = `${profileKey}:${identifier}`;

  let entry = buckets.get(key);
  if (!entry) {
    entry = { timestamps: [] };
    buckets.set(key, entry);
  }

  // Prune expired timestamps
  entry.timestamps = entry.timestamps.filter((ts) => ts > windowStart);

  if (entry.timestamps.length >= config.maxRequests) {
    const oldest = entry.timestamps[0] ?? now;
    const resetAt = oldest + config.windowMs;
    const retryAfterSeconds = Math.max(1, Math.ceil((resetAt - now) / 1000));
    return {
      allowed: false,
      remaining: 0,
      resetAt,
      retryAfterSeconds,
    };
  }

  entry.timestamps.push(now);
  return {
    allowed: true,
    remaining: Math.max(0, config.maxRequests - entry.timestamps.length),
    resetAt: now + config.windowMs,
    retryAfterSeconds: 0,
  };
}

export function resetAllRateLimits(): void {
  buckets.clear();
}
