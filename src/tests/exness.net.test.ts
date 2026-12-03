import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { detectInstruments, normalizeGateway, parseExnessPrivateKey, signedHeaders } from '@/lib/market/exnessFeed';
import { offsetFor } from '@/lib/store/useBrokerOffset';

// npx vitest run -c vitest.net.config.ts src/tests/exness.net.test.ts   (add RUN_NET=1 for the live probe)
const seed = randomBytes(32);
const privateKey = parseExnessPrivateKey(seed.toString('hex') + randomBytes(32).toString('hex')); // Exness format: seed + public key
const creds = { apiKey: 'exnsk-test-0001', privateKey, accountId: '123456', gateway: 'https://api.exness.com' };

describe('Exness request signing', () => {
  it('signs the decoded EXN-DATA bytes with Ed25519, base64url without padding', () => {
    const path = '/v1/market-data/accounts/123456/candles?instrument=XAUUSD&price_type=bid&timeframe=M15&from=2026-11-21T06%3A00%3A00Z&count=-500';
    const h = signedHeaders(creds, path);
    const bytes = Buffer.from(h['EXN-DATA']!, 'base64url');
    const payload = JSON.parse(bytes.toString('utf8')) as Record<string, unknown>;
    expect(payload).toEqual({ api_key: creds.apiKey, idempotency_key: '', timestamp: Number(h['EXN-TIMESTAMP']), sign_version: 1, method: 'GET', path, body_hash: '47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU' });
    expect(payload.body_hash).toBe(createHash('sha256').update('').digest('base64url'));
    expect(h['EXN-IDEMPOTENCY-KEY']).toBe('');
    expect(h['EXN-SIGN-VERSION']).toBe('1');
    expect(h['EXN-DATA']).not.toMatch(/[=+/]/);
    expect(h['EXN-SIGN']).not.toMatch(/[=+/]/);
    expect(verify(null, bytes, createPublicKey(privateKey), Buffer.from(h['EXN-SIGN']!, 'base64url'))).toBe(true);
    // The timestamp is Unix milliseconds, now.
    expect(Math.abs(Date.now() - Number(h['EXN-TIMESTAMP']))).toBeLessThan(5000);
  });

  it('accepts only the key formats Exness documents', () => {
    expect(() => parseExnessPrivateKey('not-a-key')).toThrow();
    expect(() => parseExnessPrivateKey('abcd')).toThrow();
    expect(parseExnessPrivateKey(seed.toString('hex')).asymmetricKeyType).toBe('ed25519');
  });

  it('sends signed headers to Exness hosts only', () => {
    expect(normalizeGateway('')).toBe('https://api.exness.com');
    expect(normalizeGateway('api.exness-api.com')).toBe('https://api.exness-api.com');
    expect(normalizeGateway('https://api.exness.com/v1/x')).toBe('https://api.exness.com');
    for (const bad of ['https://evil.example.com', 'http://api.exness.com', 'https://exness.com.evil.io', 'https://127.0.0.1']) expect(() => normalizeGateway(bad)).toThrow();
  });

  it('finds the account names for gold and bitcoin, with or without a suffix', () => {
    expect(detectInstruments(['EURUSD', 'XAUUSD', 'XAUUSDm', 'BTCUSD'])).toEqual({ 'XAU/USD': 'XAUUSD', 'BTC/USD': 'BTCUSD' });
    expect(detectInstruments(['EURUSDm', 'XAUUSDm', 'BTCUSDm'])).toEqual({ 'XAU/USD': 'XAUUSDm', 'BTC/USD': 'BTCUSDm' });
    expect(detectInstruments(['EURUSD'])).toEqual({});
  });

  it('never shifts prices that already come from the broker', () => {
    const all = { 'XAU/USD': { offset: -6, broker: '' }, 'BTC/USD': { offset: 0, broker: '' } };
    expect(offsetFor(all, 'XAU/USD', 'binance')).toBe(-6);
    expect(offsetFor(all, 'XAU/USD')).toBe(-6);
    expect(offsetFor(all, 'XAU/USD', 'exness')).toBe(0);
  });
});

describe.runIf(process.env.RUN_NET === '1')('Exness gateway (live, with a made-up key)', () => {
  it('reaches the discovery endpoint and gets the documented error model back', async () => {
    const path = '/v1/trading/access-point?account_id=123456';
    const res = await fetch(`https://api.exness.com${path}`, { headers: signedHeaders(creds, path), signal: AbortSignal.timeout(15_000) });
    const text = await res.text();
    console.log('gateway', res.status, text.slice(0, 300));
    // A made-up key must be refused, and refused as an API error, not by a web page or a missing route.
    expect([400, 401, 403]).toContain(res.status);
    expect(text).toMatch(/error_message|code/);
  }, 30_000);
});
