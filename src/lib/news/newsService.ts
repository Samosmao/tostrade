/**
 * Scheduled economic releases and market headlines.
 * Calendar: Forex Factory's public weekly feed (forecast and previous only; it carries no released "actual").
 * Headlines: public RSS feeds. Only the title, source, time and link are kept; articles are read at their source.
 * Everything is cached in memory and served stale when a source is down, so news can never stop the desk.
 */

export type Impact = 'High' | 'Medium' | 'Low' | 'Holiday';
export interface EconEvent { id: string; title: string; /** Khmer title, when it has been translated. */ titleKm?: string; currency: string; impact: Impact; time: number; forecast: string; previous: string }
export type HeadlineTopic = 'macro' | 'gold' | 'crypto';
export interface Headline { id: string; title: string; /** Khmer title, when it has been translated. */ titleKm?: string; source: string; url: string; time: number; topic: HeadlineTopic }

export interface NewsFeed {
  events: EconEvent[];
  headlines: Headline[];
  /** The high-impact US release that is holding gold signals back right now, if any. */
  hold: EconEvent | null;
  now: number;
}

const CALENDAR_URL = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
const FEEDS: Array<{ url: string; source: string; topic: HeadlineTopic; fromGoogle?: boolean }> = [
  { url: 'https://investinglive.com/feed/news', source: 'investingLive', topic: 'macro' },
  { url: 'https://news.google.com/rss/search?q=gold+price+when:1d&hl=en-US&gl=US&ceid=US:en', source: 'Google News', topic: 'gold', fromGoogle: true },
  { url: 'https://cointelegraph.com/rss', source: 'Cointelegraph', topic: 'crypto' },
  { url: 'https://www.coindesk.com/arc/outboundfeeds/rss/', source: 'CoinDesk', topic: 'crypto' },
];
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const CALENDAR_TTL = 30 * 60_000;
const HEADLINE_TTL = 10 * 60_000;
/** After a failed fetch, wait this long before asking the source again. */
const RETRY_AFTER = 3 * 60_000;

type Slot<T> = { value: T; at: number; triedAt: number; ok: boolean; pending: Promise<T> | null };
const root = globalThis as typeof globalThis & { goldvisionNews?: { calendar: Slot<EconEvent[]>; headlines: Slot<Headline[]> } };
const cache = (root.goldvisionNews ??= {
  calendar: { value: [], at: 0, triedAt: 0, ok: false, pending: null },
  headlines: { value: [], at: 0, triedAt: 0, ok: false, pending: null },
});

async function cached<T>(slot: Slot<T>, ttl: number, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  if (slot.ok && now - slot.at < ttl) return slot.value;
  if (now - slot.triedAt < RETRY_AFTER && !slot.pending) return slot.value;
  if (slot.pending) return slot.pending;
  slot.triedAt = now;
  slot.pending = load()
    .then((value) => { slot.value = value; slot.at = Date.now(); slot.ok = true; return value; })
    .catch(() => slot.value) // keep what we had; an empty list on a cold start
    .finally(() => { slot.pending = null; });
  return slot.pending;
}

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json, application/rss+xml, application/xml, text/xml, */*' }, signal: AbortSignal.timeout(10_000), cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  if (text.length > 2_000_000) throw new Error('Response too large');
  return text;
}

const clean = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

export function parseCalendar(raw: string): EconEvent[] {
  const rows = JSON.parse(raw) as unknown;
  if (!Array.isArray(rows)) throw new Error('Unexpected calendar shape');
  const out: EconEvent[] = [];
  for (const row of rows as Array<Record<string, unknown>>) {
    const ms = Date.parse(String(row.date ?? ''));
    const title = clean(row.title, 120);
    const currency = clean(row.country, 8).toUpperCase();
    const impact = clean(row.impact, 10) as Impact;
    if (!Number.isFinite(ms) || !title || !currency || !['High', 'Medium', 'Low', 'Holiday'].includes(impact)) continue;
    const time = Math.floor(ms / 1000);
    out.push({ id: `${time}:${currency}:${title}`, title, currency, impact, time, forecast: clean(row.forecast, 24), previous: clean(row.previous, 24) });
  }
  return out.sort((a, b) => a.time - b.time);
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decode(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, name: string) => ENTITIES[name.toLowerCase()] ?? m);
}
const tag = (item: string, name: string) => decode(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(item)?.[1] ?? '');

export function parseRss(xml: string, feed: { source: string; topic: HeadlineTopic; fromGoogle?: boolean }, limit = 14): Headline[] {
  const out: Headline[] = [];
  for (const item of xml.match(/<item[\s>][\s\S]*?<\/item>/gi) ?? []) {
    let title = clean(tag(item, 'title'), 220);
    let source = feed.source;
    if (feed.fromGoogle) {
      // Google News titles end with " - Publisher"; show the publisher as the source.
      const cut = title.lastIndexOf(' - ');
      if (cut > 20) { source = clean(title.slice(cut + 3), 40) || source; title = title.slice(0, cut); }
    }
    const url = tag(item, 'link').trim() || tag(item, 'guid').trim();
    const ms = Date.parse(tag(item, 'pubDate'));
    // Only real web links: a feed must not be able to hand the browser a javascript: or data: address.
    if (!title || !/^https:\/\/[^\s"'<>]+$/.test(url) || !Number.isFinite(ms)) continue;
    out.push({ id: url, title, source, url, time: Math.floor(ms / 1000), topic: feed.topic });
    if (out.length >= limit) break;
  }
  return out;
}

export function getCalendar(): Promise<EconEvent[]> {
  return cached(cache.calendar, CALENDAR_TTL, async () => parseCalendar(await fetchText(CALENDAR_URL)));
}

export function getHeadlines(): Promise<Headline[]> {
  return cached(cache.headlines, HEADLINE_TTL, async () => {
    const lists = await Promise.all(FEEDS.map((feed) => fetchText(feed.url).then((xml) => parseRss(xml, feed)).catch(() => [] as Headline[])));
    const merged = lists.flat();
    if (!merged.length) throw new Error('No headline feed answered');
    const seen = new Set<string>();
    return merged
      .filter((h) => { const key = h.title.toLowerCase(); if (seen.has(key)) return false; seen.add(key); return true; })
      .sort((a, b) => b.time - a.time);
  });
}

/** New signals pause from 30 minutes before a high-impact US release until 15 minutes after it. */
export const NEWS_HOLD_BEFORE = 30 * 60;
export const NEWS_HOLD_AFTER = 15 * 60;

/** The release that currently holds signals back, if any. Pure, so it can be tested without the network. */
export function findNewsHold(events: readonly EconEvent[], nowSec: number): EconEvent | null {
  return events.find((e) => e.impact === 'High' && e.currency === 'USD' && nowSec >= e.time - NEWS_HOLD_BEFORE && nowSec <= e.time + NEWS_HOLD_AFTER) ?? null;
}

export async function currentNewsHold(nowSec = Math.floor(Date.now() / 1000)): Promise<EconEvent | null> {
  return findNewsHold(await getCalendar(), nowSec);
}

/** A short list for the AI snapshot: US releases around now, most important first, kept small on purpose. */
export function eventsForAi(events: readonly EconEvent[], nowSec: number, max = 6) {
  return events
    .filter((e) => e.currency === 'USD' && (e.impact === 'High' || e.impact === 'Medium') && e.time >= nowSec - 3600 && e.time <= nowSec + 6 * 3600)
    .sort((a, b) => (a.impact === b.impact ? a.time - b.time : a.impact === 'High' ? -1 : 1))
    .slice(0, max)
    .map((e) => ({ title: e.title, impact: e.impact, minutesFromNow: Math.round((e.time - nowSec) / 60), forecast: e.forecast || undefined, previous: e.previous || undefined }));
}

/**
 * Recent headlines for the AI snapshot: titles only, newest first, for the market being judged.
 * Gold reads macro and gold news; bitcoin reads crypto news and, after it, macro.
 */
export function headlinesForAi(headlines: readonly Headline[], market: 'gold' | 'bitcoin', nowSec: number, max = 6) {
  const topics: HeadlineTopic[] = market === 'gold' ? ['gold', 'macro'] : ['crypto', 'macro'];
  const recent = headlines.filter((h) => topics.includes(h.topic) && h.time <= nowSec && nowSec - h.time <= 12 * 3600);
  // The market's own topic first, then the rest, each newest first.
  const ordered = [...recent].sort((a, b) => topics.indexOf(a.topic) - topics.indexOf(b.topic) || b.time - a.time);
  return ordered.slice(0, max).map((h) => ({ title: h.title.slice(0, 160), source: h.source, minutesAgo: Math.round((nowSec - h.time) / 60) }));
}

/** Clock time in Cambodia (UTC+7, no daylight saving), e.g. "20:30". */
export function cambodiaTime(sec: number): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Phnom_Penh', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(sec * 1000));
}
