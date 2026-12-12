import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { capLot } from '@/lib/autotradeAccess';
import { effectiveMaxLot, isCentAccount } from '@/lib/autotradeAccess';
import { sizeOrder } from '@/lib/autotrade';

const SaveSchema = z.object({
  action: z.literal('save'),
  mode: z.enum(['OFF', 'AUTO']),
  symbols: z.array(z.enum(['XAU/USD', 'BTC/USD'])).min(1).max(2),
  timeframes: z.array(z.enum(['M1', 'M5', 'M15', 'M30', 'H1', 'H4'])).min(1).max(6),
  sizingMode: z.enum(['FIXED', 'RISK']),
  fixedLot: z.number().min(0.01).max(5),
  btcFixedLot: z.number().min(0.01).max(5),
  riskPct: z.number().min(0.1).max(3),
  maxSpread: z.number().min(0.05).max(5),
  btcMaxSpread: z.number().min(1).max(500),
  targetMode: z.enum(['SIGNAL', 'FIXED']),
  fixedTp: z.number().min(1).max(100),
  fixedSl: z.number().min(1).max(100),
});

describe('AutoTrade settings validation & security caps', () => {
  const basePayload = {
    action: 'save' as const,
    mode: 'AUTO' as const,
    symbols: ['XAU/USD', 'BTC/USD'] as const,
    timeframes: ['M1', 'M5', 'M15', 'H1', 'H4'] as const,
    sizingMode: 'FIXED' as const,
    fixedLot: 0.02,
    btcFixedLot: 0.02,
    riskPct: 0.5,
    maxSpread: 0.6,
    btcMaxSpread: 50,
    targetMode: 'SIGNAL' as const,
    fixedTp: 15,
    fixedSl: 15,
  };

  it('accepts 5 timeframes (M1,M5,M15,H1,H4) and changing btcFixedLot from 0.05 to 0.02', () => {
    const parsed = SaveSchema.safeParse(basePayload);
    expect(parsed.success).toBe(true);
  });

  it('rejects negative/zero lots, excessive lots, empty symbols, and invalid timeframes', () => {
    expect(SaveSchema.safeParse({ ...basePayload, btcFixedLot: 0 }).success).toBe(false);
    expect(SaveSchema.safeParse({ ...basePayload, btcFixedLot: 99 }).success).toBe(false);
    expect(SaveSchema.safeParse({ ...basePayload, symbols: [] }).success).toBe(false);
    expect(SaveSchema.safeParse({ ...basePayload, timeframes: ['W1'] }).success).toBe(false);
  });

  it('enforces admin maxLot cap server-side regardless of client input', () => {
    expect(capLot(5.0, 0.05)).toBe(0.05);
    expect(capLot(0.02, 5.0)).toBe(0.02);
  });
});

describe('Cent account (USC / XAUUSDc) auto-trade sizing & caps', () => {
  it('detects Cent accounts by currency or c-suffix instrument and scales maxLot 100x', () => {
    expect(isCentAccount('USC', 'XAUUSDc')).toBe(true);
    expect(isCentAccount('USD', 'XAUUSDc')).toBe(true);
    expect(isCentAccount('USD', 'XAUUSDm')).toBe(false);
    expect(effectiveMaxLot(0.05, false)).toBe(0.05);
    expect(effectiveMaxLot(0.05, true)).toBe(5);
    expect(effectiveMaxLot(2, true)).toBe(100);
  });

  it('sizes RISK orders accurately on a Cent account (10,000 USC = $100)', () => {
    const res = sizeOrder({
      sizingMode: 'RISK',
      fixedLot: 0.1,
      riskPct: 1,
      balance: 10_000,
      slDistance: 10,
      contractSize: 100,
      volumeMin: 0.01,
      volumeStep: 0.01,
      volumeMax: 5,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.lotsA).toBe(0.05);
      expect(res.lotsB).toBe(0.05);
    }
  });
});
