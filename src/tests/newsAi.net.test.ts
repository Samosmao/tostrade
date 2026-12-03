import { describe, expect, it } from 'vitest';
import { headlinesForAi, type Headline } from '@/lib/news/newsService';

const now = 1_795_000_000;
const h = (title: string, topic: Headline['topic'], minutesAgo: number): Headline => ({ id: title, title, source: 'Src', url: 'https://example.com/' + encodeURIComponent(title), time: now - minutesAgo * 60, topic });

describe('headlines for the AI panel', () => {
  const list = [h('Fed speaker', 'macro', 30), h('Gold slips', 'gold', 90), h('Bitcoin ETF flows', 'crypto', 10), h('Old gold story', 'gold', 13 * 60), h('From the future', 'gold', -5), h('Gold rebounds', 'gold', 20)];

  it('gives gold its own news first, then macro, newest first, and nothing about crypto', () => {
    expect(headlinesForAi(list, 'gold', now).map((x) => x.title)).toEqual(['Gold rebounds', 'Gold slips', 'Fed speaker']);
    expect(headlinesForAi(list, 'gold', now)[0]).toEqual({ title: 'Gold rebounds', source: 'Src', minutesAgo: 20 });
  });

  it('gives bitcoin crypto news first, then macro', () => {
    expect(headlinesForAi(list, 'bitcoin', now).map((x) => x.title)).toEqual(['Bitcoin ETF flows', 'Fed speaker']);
  });

  it('keeps the list short', () => {
    const many = Array.from({ length: 20 }, (_, i) => h(`Gold ${i}`, 'gold', i + 1));
    expect(headlinesForAi(many, 'gold', now)).toHaveLength(6);
  });
});
