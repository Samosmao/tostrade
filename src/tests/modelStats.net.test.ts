import { describe, expect, it } from 'vitest';
import { modelStats } from '@/lib/signals/modelStats';

const votes = (...v: Array<[string, string | null, string?]>) => JSON.stringify(v.map(([label, vote, model]) => ({ label, vote, ...(model ? { model } : {}) })));

describe('win rate per AI model', () => {
  it('scores agreement, dissent and silence against the outcome', () => {
    const stats = modelStats([
      { direction: 'BUY', status: 'TP1', votesJson: votes(['A', 'BUY', 'a-2'], ['B', 'BUY'], ['C', 'WAIT']) },
      { direction: 'SELL', status: 'SL', votesJson: votes(['A', 'SELL', 'a-1'], ['B', 'SELL'], ['C', 'BUY']) },
      { direction: 'BUY', status: 'SL', votesJson: votes(['A', 'BUY'], ['B', null], ['C', 'BUY']) },
      { direction: 'BUY', status: 'EXPIRED', votesJson: votes(['A', 'BUY'], ['B', 'BUY']) },
      { direction: 'BUY', status: 'TP2', votesJson: 'not json' },
    ]);
    const a = stats.find((s) => s.label === 'A')!;
    expect(a).toMatchObject({ model: 'a-2', agreed: 3, agreedWins: 1, agreedLosses: 2, winRate: 33, disagreed: 0, noAnswer: 0 });
    const b = stats.find((s) => s.label === 'B')!;
    expect(b).toMatchObject({ model: null, agreed: 2, agreedWins: 1, winRate: 50, noAnswer: 1 });
    const c = stats.find((s) => s.label === 'C')!;
    expect(c).toMatchObject({ agreed: 1, agreedLosses: 1, winRate: 0, disagreed: 2, disagreedRight: 1 });
  });

  it('returns nothing when no signal has closed', () => {
    expect(modelStats([{ direction: 'BUY', status: 'OPEN', votesJson: votes(['A', 'BUY']) }])).toEqual([]);
  });
});
