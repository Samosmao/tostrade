import { describe, expect, it } from 'vitest';
import { cambodiaTime, eventsForAi, findNewsHold, getCalendar, getHeadlines, parseCalendar, parseRss, type EconEvent } from '@/lib/news/newsService';

// npx vitest run -c vitest.net.config.ts src/tests/news.net.test.ts   (add RUN_NET=1 for the live part)
const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const event = (title: string, iso: string, impact: EconEvent['impact'] = 'High', currency = 'USD'): EconEvent => ({ id: title, title, currency, impact, time: at(iso), forecast: '', previous: '' });

describe('news rules', () => {
  it('reads the calendar feed and keeps real UTC instants', () => {
    const events = parseCalendar(JSON.stringify([
      { title: 'CPI m/m', country: 'USD', date: '2026-11-18T08:30:00-05:00', impact: 'High', forecast: '0.3%', previous: '0.1%' },
      { title: 'Broken', country: 'USD', date: 'not a date', impact: 'High' },
      { title: '<b>Odd</b> impact', country: 'USD', date: '2026-11-18T09:00:00-05:00', impact: 'Extreme' },
    ]));
    expect(events).toHaveLength(1);
    expect(events[0]!.time).toBe(at('2026-11-18T13:30:00Z'));
    // 08:30 New York is 20:30 in Phnom Penh.
    expect(cambodiaTime(events[0]!.time)).toBe('20:30');
  });

  it('pauses gold from 30 minutes before to 15 minutes after a high-impact US release, and at no other time', () => {
    const events = [event('NFP', '2026-11-18T13:30:00Z'), event('ECB Rate', '2026-11-18T15:00:00Z', 'High', 'EUR'), event('Minor', '2026-11-18T17:00:00Z', 'Medium')];
    expect(findNewsHold(events, at('2026-11-18T12:59:00Z'))).toBeNull();
    expect(findNewsHold(events, at('2026-11-18T13:00:00Z'))?.title).toBe('NFP');
    expect(findNewsHold(events, at('2026-11-18T13:45:00Z'))?.title).toBe('NFP');
    expect(findNewsHold(events, at('2026-11-18T13:46:00Z'))).toBeNull();
    // Other currencies and medium impact never pause the desk.
    expect(findNewsHold(events, at('2026-11-18T15:00:00Z'))).toBeNull();
    expect(findNewsHold(events, at('2026-11-18T17:00:00Z'))).toBeNull();
  });

  it('gives the AI a short, US-only list around now', () => {
    const now = at('2026-11-18T12:00:00Z');
    const list = eventsForAi([event('Old', '2026-11-18T09:00:00Z'), event('Soon medium', '2026-11-18T12:30:00Z', 'Medium'), event('NFP', '2026-11-18T13:30:00Z'), event('Euro', '2026-11-18T13:00:00Z', 'High', 'EUR'), event('Tomorrow', '2026-11-19T13:30:00Z')], now);
    expect(list.map((e) => e.title)).toEqual(['NFP', 'Soon medium']);
    expect(list[0]!.minutesFromNow).toBe(90);
  });

  it('keeps only safe links and plain text from RSS', () => {
    const xml = `<rss><channel>
      <item><title><![CDATA[Gold slips as dollar firms &amp; yields rise - Reuters]]></title><link>https://example.com/a</link><pubDate>Fri, 20 Nov 2026 10:00:00 GMT</pubDate></item>
      <item><title>Bad link</title><link>javascript:alert(1)</link><pubDate>Fri, 20 Nov 2026 10:00:00 GMT</pubDate></item>
      <item><title>&lt;script&gt;x&lt;/script&gt; Markets steady</title><link>https://example.com/b</link><pubDate>Fri, 20 Nov 2026 11:00:00 GMT</pubDate></item>
    </channel></rss>`;
    const items = parseRss(xml, { source: 'Google News', topic: 'gold', fromGoogle: true });
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ title: 'Gold slips as dollar firms & yields rise', source: 'Reuters', url: 'https://example.com/a' });
    expect(items[1]!.title).not.toMatch(/[<>]/);
  });
});

describe.runIf(process.env.RUN_NET === '1')('news sources (live)', () => {
  it('fetches this week and current headlines', async () => {
    const events = await getCalendar();
    const headlines = await getHeadlines();
    const high = events.filter((e) => e.impact === 'High' && e.currency === 'USD');
    console.log('events', events.length, 'high USD', high.map((e) => `${cambodiaTime(e.time)} ${e.title}`).slice(0, 8));
    console.log('headlines', headlines.length, Object.fromEntries(['macro', 'gold', 'crypto'].map((t) => [t, headlines.filter((h) => h.topic === t).length])), headlines.slice(0, 3).map((h) => `${h.source}: ${h.title}`));
    expect(events.length).toBeGreaterThan(10);
    expect(headlines.length).toBeGreaterThan(10);
    expect(headlines.every((h) => h.url.startsWith('https://'))).toBe(true);
  }, 40_000);
});
