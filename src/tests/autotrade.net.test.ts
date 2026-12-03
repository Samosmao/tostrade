import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/db/prisma', () => ({ prisma: {} }));
import { sizeOrder } from '@/lib/autotrade';

const base = { fixedLot: 0.01, riskPct: 0.5, balance: 10_000, slDistance: 10, contractSize: 100, volumeMin: 0.01, volumeStep: 0.01, volumeMax: 100 };

describe('auto trade sizing', () => {
  it('risk mode: 0.5% of 10k with a $10 stop is 0.05 lot, split 0.02 + 0.03', () => {
    expect(sizeOrder({ ...base, sizingMode: 'RISK' })).toEqual({ ok: true, lotsA: 0.02, lotsB: 0.03 });
  });
  it('risk mode refuses to round up to the minimum lot', () => {
    const r = sizeOrder({ ...base, sizingMode: 'RISK', balance: 100 });
    expect(r.ok).toBe(false);
  });
  it('fixed 0.01 cannot be split, so it is one leg', () => {
    expect(sizeOrder({ ...base, sizingMode: 'FIXED' })).toEqual({ ok: true, lotsA: 0.01, lotsB: 0 });
  });
  it('fixed 0.10 splits evenly', () => {
    expect(sizeOrder({ ...base, sizingMode: 'FIXED', fixedLot: 0.1 })).toEqual({ ok: true, lotsA: 0.05, lotsB: 0.05 });
  });
});
