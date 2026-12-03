import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { decryptSecret, encryptSecret } from '@/lib/security/encryption';

export const BRIDGE_MAX_CLOCK_SKEW_SECONDS = 60;

export function hashBridgeToken(rawToken: string): string {
  return createHash('sha256').update(rawToken.trim(), 'utf8').digest('hex');
}

export function computeBridgeHmacSignature(params: {
  secret: string;
  timestamp: string;
  method: string;
  path: string;
  rawBody: string;
}): string {
  const payload = `${params.timestamp}.${params.method.toUpperCase()}.${params.path}.${params.rawBody}`;
  return createHmac('sha256', params.secret).update(payload, 'utf8').digest('hex');
}

export function verifyBridgeHmacSignature(params: {
  secret: string;
  timestamp: string;
  method: string;
  path: string;
  rawBody: string;
  providedSignature: string;
  nowSeconds?: number;
}): { ok: boolean; reason?: string } {
  const nowSec = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  const tsNum = Number(params.timestamp);
  if (!Number.isInteger(tsNum) || Math.abs(nowSec - tsNum) > BRIDGE_MAX_CLOCK_SKEW_SECONDS) {
    return { ok: false, reason: 'Bridge timestamp expired or invalid.' };
  }

  const expected = computeBridgeHmacSignature(params);
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(params.providedSignature.trim().toLowerCase(), 'hex');
  if (a.length === 0 || a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, reason: 'Bridge HMAC signature mismatch.' };
  }
  return { ok: true };
}

export function generateBridgeCredentials() {
  const rawToken = `gv_br_${randomBytes(24).toString('hex')}`;
  const rawHmacSecret = randomBytes(32).toString('hex');
  return {
    rawToken,
    tokenHash: hashBridgeToken(rawToken),
    rawHmacSecret,
    hmacSecretEnc: encryptSecret(rawHmacSecret).encryptedValue,
  };
}

export interface AuthenticatedBridgeContext {
  bridgeHostId: string;
  bridgeHostName: string;
  hostType: 'WINDOWS_VPS' | 'WINDOWS_PC';
  account: {
    id: string;
    userId: string;
    accountNumber: string;
    serverName: string;
    accountMode: 'DEMO' | 'LIVE';
    liveExecutionEnabled: boolean;
    balance: number;
    equity: number;
    margin: number;
    freeMargin: number;
    leverage: number;
    contractSize: number;
    volumeMin: number;
    volumeMax: number;
    volumeStep: number;
    activeBridgeHostId: string | null;
  };
  rawBody: string;
}

export async function authenticateBridgeRequest(
  req: NextRequest,
  /** allowLive: the caller checks the member's real-account permission itself (auto trade). Everything else stays demo-only. */
  options: { allowLive?: boolean } = {}
): Promise<
  | { ok: true; context: AuthenticatedBridgeContext }
  | { ok: false; status: number; error: string }
> {
  const authHeader = req.headers.get('authorization') ?? '';
  const rawToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const timestamp = req.headers.get('x-bridge-timestamp') ?? '';
  const signature = req.headers.get('x-bridge-signature') ?? '';

  if (!rawToken || !timestamp || !signature) {
    return { ok: false, status: 401, error: 'Missing bridge authentication headers.' };
  }

  const tokenHash = hashBridgeToken(rawToken);
  const bridgeHost = await prisma.bridgeHost.findUnique({
    where: { tokenHash },
    include: { account: true },
  });

  if (!bridgeHost || !bridgeHost.isActive) {
    return { ok: false, status: 401, error: 'Invalid or inactive bridge host token.' };
  }

  if (!options.allowLive && (bridgeHost.account.accountMode !== 'DEMO' || bridgeHost.account.liveExecutionEnabled)) {
    return {
      ok: false,
      status: 403,
      error: 'LIVE / real-money accounts are strictly prohibited. DEMO account required.',
    };
  }

  if (
    bridgeHost.account.activeBridgeHostId &&
    bridgeHost.account.activeBridgeHostId !== bridgeHost.id
  ) {
    return {
      ok: false,
      status: 409,
      error: 'Bridge host is not the active execution bridge for this DEMO account.',
    };
  }

  const rawBody = await req.text();
  const secret = decryptSecret(bridgeHost.hmacSecretEnc);
  const sigCheck = verifyBridgeHmacSignature({
    secret,
    timestamp,
    method: req.method,
    path: new URL(req.url).pathname,
    rawBody,
    providedSignature: signature,
  });

  if (!sigCheck.ok) {
    return { ok: false, status: 401, error: sigCheck.reason ?? 'Invalid bridge signature.' };
  }

  return {
    ok: true,
    context: {
      bridgeHostId: bridgeHost.id,
      bridgeHostName: bridgeHost.name,
      hostType: bridgeHost.hostType,
      account: bridgeHost.account,
      rawBody,
    },
  };
}
