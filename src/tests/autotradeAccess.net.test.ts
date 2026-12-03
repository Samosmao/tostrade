import { describe, expect, it } from 'vitest';
import { cambodiaDayKey, capLot, dailyLossPct, dailyLossReached, mayTrade, toAccess } from '@/lib/autotradeAccess';

describe('auto trade access', () => {
  it('treats anything unknown as no access', () => {
    expect(toAccess('LIVE')).toBe('LIVE');
    expect(toAccess('DEMO')).toBe('DEMO');
    expect(toAccess('live')).toBe('NONE');
    expect(toAccess(undefined)).toBe('NONE');
  });

  it('never trades without a grant', () => {
    expect(mayTrade('NONE', 'DEMO', true).ok).toBe(false);
    expect(mayTrade('NONE', 'LIVE', true).ok).toBe(false);
  });

  it('lets a demo grant trade demo accounts only', () => {
    expect(mayTrade('DEMO', 'DEMO', false).ok).toBe(true);
    expect(mayTrade('DEMO', 'LIVE', true).ok).toBe(false);
  });

  it('needs the member to accept the risk before a real account trades', () => {
    expect(mayTrade('LIVE', 'DEMO', false).ok).toBe(true);
    expect(mayTrade('LIVE', 'LIVE', false).ok).toBe(false);
    expect(mayTrade('LIVE', 'LIVE', true).ok).toBe(true);
  });

  it('measures the daily loss from the first reading of the Cambodia day', () => {
    expect(cambodiaDayKey(new Date('2026-11-21T16:59:59Z'))).toBe('2026-11-21');
    expect(cambodiaDayKey(new Date('2026-11-21T17:00:00Z'))).toBe('2026-11-22');
    expect(dailyLossPct(1000, 970)).toBeCloseTo(3);
    expect(dailyLossPct(1000, 1050)).toBeCloseTo(-5);
    expect(dailyLossPct(null, 970)).toBe(0);
    expect(dailyLossReached(1000, 970, 3)).toBe(true);
    expect(dailyLossReached(1000, 975, 3)).toBe(false);
    expect(dailyLossReached(1000, 100, 0)).toBe(false);
  });

  it('holds a lot to the admin cap', () => {
    expect(capLot(0.5, 0.05)).toBe(0.05);
    expect(capLot(0.02, 0.05)).toBe(0.02);
  });
});
