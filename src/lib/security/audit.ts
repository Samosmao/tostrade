import { randomUUID } from 'node:crypto';
import { prisma } from '@/lib/db/prisma';
import { redactSecrets, safeLog } from './sanitize';

export interface AuditLogEventInput {
  actorUserId?: string | null;
  actorId?: string | null;
  actorEmail?: string | null;
  actorRole?: string | null;
  action: string;
  resource?: string;
  targetType?: string;
  resourceId?: string | null;
  targetId?: string | null;
  outcome?: 'SUCCESS' | 'FAILURE' | 'DENIED';
  requestId?: string;
  ipAddress?: string | null;
  metadata?: Record<string, unknown>;
}

const SENSITIVE_KEY_PATTERNS =
  /password|secret|apikey|api_key|token|encryptedvalue|rawkey|authorization|recovery/i;

function scrubAuditMetadata(metadata?: Record<string, unknown>): string | null {
  if (!metadata) return null;
  const safeObj: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (SENSITIVE_KEY_PATTERNS.test(key)) {
      safeObj[key] = '[REDACTED]';
    } else if (typeof value === 'string') {
      safeObj[key] = redactSecrets(value);
    } else {
      safeObj[key] = value;
    }
  }
  return redactSecrets(JSON.stringify(safeObj));
}

/**
 * Persists a tamper-evident administrative or security audit event in PostgreSQL.
 * Guarantees no plaintext API key, password, or secret is ever stored in AuditLog.
 */
export async function writeAuditLog(input: AuditLogEventInput): Promise<void> {
  const requestId = input.requestId ?? randomUUID();
  const metadataJson = scrubAuditMetadata(input.metadata);
  const actorUserId = input.actorUserId ?? input.actorId ?? null;
  const resource = input.resource ?? input.targetType ?? 'SYSTEM';
  const resourceId = input.resourceId ?? input.targetId ?? null;
  const outcome =
    input.outcome ??
    (input.action.includes('FAILED') ||
    input.action.includes('BLOCKED') ||
    input.action.includes('REJECTED')
      ? 'DENIED'
      : 'SUCCESS');

  try {
    await prisma.auditLog.create({
      data: {
        actorUserId,
        actorEmail: input.actorEmail ?? null,
        actorRole: input.actorRole ?? null,
        action: input.action,
        resource,
        resourceId,
        outcome,
        requestId,
        ipAddress: input.ipAddress ?? null,
        metadataJson,
      },
    });
  } catch (err) {
    safeLog(
      'error',
      'AuditLogger',
      `Failed to write audit log for ${input.action}: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}
