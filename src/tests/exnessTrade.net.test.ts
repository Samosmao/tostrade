import { createHash, createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseSnapshot, signedTradeHeaders, type TradeCredentials } from '@/lib/exness/tradeClient';

const { privateKey } = generateKeyPairSync('ed25519');
const creds: TradeCredentials = { apiKey: 'key-123', privateKey, accountId: '152706877', gateway: 'https://api.exness.com' };

describe('Exness trading client', () => {
  it('signs a write with its method, body hash and idempotency key', () => {
    const body = JSON.stringify({ instrument: 'XAUUSDm', side: 'buy', volume: '0.01' });
    const path = '/v1/trading/accounts/152706877/positions';
    const h = signedTradeHeaders(creds, 'POST', path, body, 'order-1-A', 1_795_000_000_000);
    const data = Buffer.from(h['EXN-DATA']!, 'base64url');
    expect(JSON.parse(data.toString('utf8'))).toEqual({
      api_key: 'key-123', idempotency_key: 'order-1-A', timestamp: 1_795_000_000_000, sign_version: 1, method: 'POST', path,
      body_hash: createHash('sha256').update(body, 'utf8').digest('base64url'),
    });
    expect(h['EXN-IDEMPOTENCY-KEY']).toBe('order-1-A');
    expect(h['Content-Type']).toBe('application/json');
    expect(verify(null, data, createPublicKey(privateKey), Buffer.from(h['EXN-SIGN']!, 'base64url'))).toBe(true);
  });

  it('signs a read with the empty body hash and no content type', () => {
    const h = signedTradeHeaders(creds, 'GET', '/v1/trading/accounts/152706877/snapshot');
    const data = JSON.parse(Buffer.from(h['EXN-DATA']!, 'base64url').toString('utf8')) as { method: string; body_hash: string; idempotency_key: string };
    expect(data.method).toBe('GET');
    expect(data.idempotency_key).toBe('');
    expect(data.body_hash).toBe(createHash('sha256').update('').digest('base64url'));
    expect(h['Content-Type']).toBeUndefined();
  });

  it('reads balance, open positions and their protection orders from a snapshot', () => {
    const snap = parseSnapshot({
      account_state: { balance: '1000.50', equity: '990.25', used_margin: '12.00' },
      positions: [
        { position_id: '11', direction: 'buy', instrument: 'XAUUSDm', volume: '0.02', open_price: '3534.91', state: 'open', create_time: '2026-11-21T10:00:00+00:00' },
        { position_id: '12', direction: 'sell', instrument: 'BTCUSDm', volume: '0.01', state: 'closed', create_time: '2026-11-21T09:00:00+00:00' },
      ],
      orders: [
        { order_id: '501', position_id: '11', order_type: 'sltp', state: 'placed', stop_loss_price: '3519.91', take_profit_price: '3544.91' },
        { order_id: '502', order_type: 'limit', state: 'placed', price: '3500' },
        { order_id: '503', position_id: '11', order_type: 'sltp', state: 'cancelled', stop_loss_price: '3500' },
      ],
    });
    expect(snap).toMatchObject({ balance: 1000.5, equity: 990.25, usedMargin: 12 });
    expect(snap.positions).toEqual([{ id: '11', side: 'buy', instrument: 'XAUUSDm', volume: 0.02, openPrice: 3534.91, createdAt: Date.parse('2026-11-21T10:00:00+00:00') }]);
    expect(snap.protections).toEqual([{ orderId: '501', positionId: '11', stopLoss: 3519.91, takeProfit: 3544.91 }]);
  });

  it('survives an empty or broken snapshot', () => {
    expect(parseSnapshot(null)).toEqual({ balance: 0, equity: 0, usedMargin: 0, positions: [], protections: [] });
  });
});
