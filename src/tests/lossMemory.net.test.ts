import { describe, expect, it } from 'vitest';
import { buildLossMemory, memoryCautions, sessionOf, type MemoryRow } from '@/lib/signals/lossMemory';

const row = (direction: string, status: string, hourUtc: number, extra: Partial<MemoryRow> = {}): MemoryRow => ({
  direction, status, createdAt: new Date(Date.UTC(2026, 10, 20, hourUtc, 5)), regime: null, quality: 82, strategiesAgainst: 0, cautionsJson: '[]', votesJson: '[]', ...extra,
});

describe('loss memory', () => {
  it('names the session from the UTC hour', () => {
    expect(sessionOf(new Date(Date.UTC(2026, 10, 20, 3)))).toBe('Asia');
    expect(sessionOf(new Date(Date.UTC(2026, 10, 20, 9)))).toBe('London');
    expect(sessionOf(new Date(Date.UTC(2026, 10, 20, 14)))).toBe('London-NY overlap');
    expect(sessionOf(new Date(Date.UTC(2026, 10, 20, 18)))).toBe('New York');
    expect(sessionOf(new Date(Date.UTC(2026, 10, 20, 22)))).toBe('Late');
  });

  it('finds the condition that keeps losing and warns when the new signal shares it', () => {
    const rows: MemoryRow[] = [
      // BUY in the overlap: 2 wins, 7 losses.
      ...Array.from({ length: 7 }, () => row('BUY', 'SL', 14, { votesJson: JSON.stringify([{ vote: 'BUY', reason: { en: 'Momentum is strong.' } }]), cautionsJson: '["Overbought (RSI 74)"]' })),
      ...Array.from({ length: 2 }, () => row('BUY', 'TP1', 14)),
      // SELL in London: 6 wins, 1 loss.
      ...Array.from({ length: 6 }, () => row('SELL', 'TP2', 9)),
      row('SELL', 'SL', 9),
      row('SELL', 'EXPIRED', 9),
      row('SELL', 'OPEN', 9),
    ];
    const memory = buildLossMemory(rows, { direction: 'BUY', session: 'London-NY overlap', regime: null });
    expect(memory).toMatchObject({ closed: 16, wins: 8, losses: 8, winRate: 50 });
    const weak = memory.buckets.find((b) => b.label === 'BUY in London-NY overlap')!;
    expect(weak).toMatchObject({ wins: 2, losses: 7, winRate: 22, appliesNow: true, weak: true });
    expect(memory.buckets.find((b) => b.label === 'SELL in London')).toMatchObject({ winRate: 86, appliesNow: false, weak: false });
    expect(memory.buckets[0]!.appliesNow).toBe(true);
    expect(memory.recentLosses).toHaveLength(4);
    expect(memory.recentLosses[0]).toMatchObject({ direction: 'BUY', session: 'London-NY overlap', cautions: ['Overbought (RSI 74)'], aiSaid: 'Momentum is strong.' });
    const notes = memoryCautions(memory);
    expect(notes.length).toBeGreaterThan(0);
    expect(notes.length).toBeLessThanOrEqual(2);
    expect(notes.some((n) => n.includes('has won only 22% here (2 of 9)'))).toBe(true);
    // The same history gives a SELL in London no warning.
    expect(memoryCautions(buildLossMemory(rows, { direction: 'SELL', session: 'London', regime: null }))).toEqual([]);
  });

  it('stays quiet on a thin history', () => {
    const memory = buildLossMemory([row('BUY', 'SL', 14), row('BUY', 'SL', 14), row('BUY', 'SL', 14)], { direction: 'BUY', session: 'London-NY overlap', regime: null });
    expect(memory.buckets).toEqual([]);
    expect(memoryCautions(memory)).toEqual([]);
  });
});
