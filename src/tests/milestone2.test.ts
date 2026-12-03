import { describe, expect, it } from 'vitest';
import {
  computeBridgeHmacSignature,
  generateBridgeCredentials,
  hashBridgeToken,
  verifyBridgeHmacSignature,
} from '@/lib/bridge/bridgeAuth';
import { decryptSecret } from '@/lib/security/encryption';

describe('Milestone 2 â€” Bridge Auth & HMAC Security', () => {
  it('verifies valid HMAC-SHA256 signature and rejects tampered or expired requests', () => {
    const secret = 'test-hmac-secret-0123456789abcdef';
    const nowSec = 1_763_400_000;
    const body = JSON.stringify({ balance: 10000, accountMode: 'DEMO' });

    const sig = computeBridgeHmacSignature({
      secret,
      timestamp: String(nowSec),
      method: 'POST',
      path: '/api/bridge/heartbeat',
      rawBody: body,
    });

    expect(
      verifyBridgeHmacSignature({
        secret,
        timestamp: String(nowSec),
        method: 'POST',
        path: '/api/bridge/heartbeat',
        rawBody: body,
        providedSignature: sig,
        nowSeconds: nowSec + 10,
      }).ok
    ).toBe(true);

    // Expired timestamp (> 60s skew)
    expect(
      verifyBridgeHmacSignature({
        secret,
        timestamp: String(nowSec),
        method: 'POST',
        path: '/api/bridge/heartbeat',
        rawBody: body,
        providedSignature: sig,
        nowSeconds: nowSec + 120,
      }).ok
    ).toBe(false);

    // Tampered body
    expect(
      verifyBridgeHmacSignature({
        secret,
        timestamp: String(nowSec),
        method: 'POST',
        path: '/api/bridge/heartbeat',
        rawBody: '{"balance":99999}',
        providedSignature: sig,
        nowSeconds: nowSec,
      }).ok
    ).toBe(false);
  });

  it('generates hashed token and AES-256-GCM encrypted HMAC secret', () => {
    process.env.APP_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const creds = generateBridgeCredentials();
    expect(creds.rawToken.startsWith('gv_br_')).toBe(true);
    expect(hashBridgeToken(creds.rawToken)).toBe(creds.tokenHash);
    expect(decryptSecret(creds.hmacSecretEnc)).toBe(creds.rawHmacSecret);
  });
});
