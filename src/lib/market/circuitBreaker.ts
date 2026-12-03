import { CircuitState, ProviderHealthStatus, ProviderId } from '@/types/market';

export class ProviderRequestError extends Error {
  public readonly statusCode?: number;
  public readonly retryAfterMs?: number;
  public readonly isRateLimit: boolean;
  public readonly isTransient: boolean;

  constructor(
    message: string,
    options?: {
      statusCode?: number;
      retryAfterMs?: number;
      isRateLimit?: boolean;
      isTransient?: boolean;
    }
  ) {
    super(message);
    this.name = 'ProviderRequestError';
    this.statusCode = options?.statusCode;
    this.retryAfterMs = options?.retryAfterMs;
    this.isRateLimit = Boolean(options?.isRateLimit || options?.statusCode === 429);
    this.isTransient = options?.isTransient ?? true;
  }
}

export function parseRetryAfterHeader(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(seconds * 1000, 300_000);
  }
  const dateMs = Date.parse(headerValue);
  if (!Number.isNaN(dateMs)) {
    const diff = dateMs - Date.now();
    if (diff > 0) return Math.min(diff, 300_000);
  }
  return undefined;
}

export class ProviderCircuitBreaker {
  private state: CircuitState = 'CLOSED';
  private consecutiveFailures = 0;
  private lastSuccessAt: number | null = null;
  private lastFailureAt: number | null = null;
  private lastError: string | null = null;
  private cooldownUntil: number | null = null;
  private rateLimitRemaining: number | null = null;
  private latencyMs: number | null = null;

  constructor(
    public readonly id: ProviderId,
    public readonly name: string,
    public readonly priority: number,
    public readonly isDemo: boolean,
    private readonly failureThreshold = 2,
    private readonly defaultCooldownMs = 45_000
  ) {}

  canAttempt(now = Date.now()): boolean {
    if (this.state === 'CLOSED') return true;
    if (this.state === 'OPEN') {
      if (this.cooldownUntil && now >= this.cooldownUntil) {
        this.state = 'HALF_OPEN';
        return true;
      }
      return false;
    }
    // HALF_OPEN allows a single probe
    return true;
  }

  recordSuccess(latencyMs: number, rateLimitRemaining?: number | null): void {
    this.state = 'CLOSED';
    this.consecutiveFailures = 0;
    this.lastSuccessAt = Date.now();
    this.lastError = null;
    this.cooldownUntil = null;
    this.latencyMs = Math.round(latencyMs);
    if (rateLimitRemaining !== undefined) {
      this.rateLimitRemaining = rateLimitRemaining;
    }
  }

  recordFailure(error: unknown, customCooldownMs?: number): void {
    const now = Date.now();
    this.consecutiveFailures += 1;
    this.lastFailureAt = now;
    const errMessage = error instanceof Error ? error.message : String(error);
    this.lastError = errMessage;

    if (error instanceof ProviderRequestError && error.isRateLimit) {
      // Immediately open circuit on HTTP 429 rate limit and respect Retry-After
      this.state = 'OPEN';
      const waitMs = error.retryAfterMs ?? customCooldownMs ?? 60_000;
      this.cooldownUntil = now + waitMs;
      this.rateLimitRemaining = 0;
      return;
    }

    if (this.state === 'HALF_OPEN' || this.consecutiveFailures >= this.failureThreshold) {
      this.state = 'OPEN';
      const backoffFactor = Math.min(4, Math.pow(2, this.consecutiveFailures - this.failureThreshold));
      const waitMs = customCooldownMs ?? this.defaultCooldownMs * backoffFactor;
      this.cooldownUntil = now + waitMs;
    }
  }

  reset(): void {
    this.state = 'CLOSED';
    this.consecutiveFailures = 0;
    this.lastError = null;
    this.cooldownUntil = null;
  }

  getStatus(configured: boolean): ProviderHealthStatus {
    const now = Date.now();
    if (this.state === 'OPEN' && this.cooldownUntil && now >= this.cooldownUntil) {
      this.state = 'HALF_OPEN';
    }
    return {
      id: this.id,
      name: this.name,
      priority: this.priority,
      configured,
      available: configured && this.canAttempt(now),
      circuitState: this.state,
      consecutiveFailures: this.consecutiveFailures,
      lastSuccessAt: this.lastSuccessAt,
      lastFailureAt: this.lastFailureAt,
      lastError: this.lastError,
      cooldownUntil: this.cooldownUntil,
      rateLimitRemaining: this.rateLimitRemaining,
      latencyMs: this.latencyMs,
      isDemo: this.isDemo,
    };
  }
}

/**
 * Executes an async operation with bounded retries and exponential backoff
 * for transient errors, while immediately aborting on 429 rate-limits or non-retryable errors.
 */
export async function executeWithRetry<T>(
  fn: () => Promise<T>,
  options: { maxRetries?: number; baseDelayMs?: number } = {}
): Promise<T> {
  const maxRetries = options.maxRetries ?? 1;
  const baseDelayMs = options.baseDelayMs ?? 250;

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (err instanceof ProviderRequestError) {
        if (err.isRateLimit || !err.isTransient) {
          throw err;
        }
      }
      if (attempt < maxRetries) {
        const delay = baseDelayMs * Math.pow(2, attempt);
        await new Promise((r) => setTimeout(r, delay));
      }
    }
  }
  throw lastError;
}
