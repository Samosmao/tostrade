import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { checkRateLimit, getClientIp } from '@/lib/security/rateLimit';
import { findNewsHold, getCalendar, getHeadlines, type NewsFeed } from '@/lib/news/newsService';
import { khmerTitles } from '@/lib/news/translate';

/** This week's economic calendar and current headlines, for the News tab and the chart markers. */
export async function GET(req: NextRequest) {
  if (!(await getAuthenticatedDatabaseActor(req))) return NextResponse.json({ error: 'Sign in to see news.' }, { status: 401 });
  const rl = checkRateLimit('news:' + getClientIp(req), 'MARKET_DATA');
  if (!rl.allowed) return NextResponse.json({ error: 'Too many requests.' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } });
  const [events, headlines] = await Promise.all([getCalendar(), getHeadlines()]);
  const now = Math.floor(Date.now() / 1000);
  // Khmer titles for what the tab shows first: the newest headlines and the US and high-impact releases.
  const shownHeadlines = headlines.slice(0, 40);
  const shownEvents = events.filter((e) => e.currency === 'USD' || e.impact === 'High');
  const km = await khmerTitles([...shownHeadlines.map((h) => h.title), ...new Set(shownEvents.map((e) => e.title))]);
  const withKm = <T extends { title: string }>(x: T): T => (km.has(x.title) ? { ...x, titleKm: km.get(x.title) } : x);
  const feed: NewsFeed = { events: events.map(withKm), headlines: headlines.map(withKm), hold: findNewsHold(events, now), now };
  return NextResponse.json(feed, { headers: { 'Cache-Control': 'no-store' } });
}
