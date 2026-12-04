'use client';

import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, ExternalLink, Loader2, Newspaper, PauseCircle } from 'lucide-react';
import { cambodiaTime, type EconEvent, type Impact, type NewsFeed } from '@/lib/news/newsService';
import { useAppStore } from '@/lib/store/useAppStore';
import { PreNewsAiCard } from '@/components/app/PreNewsAiCard';

/** One shared poll of calendar and headlines. The chart's news lines read the same cache entry. */
export function useNews() {
  return useQuery<NewsFeed>({
    queryKey: ['news'],
    queryFn: async () => {
      const res = await fetch('/api/news', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as NewsFeed;
    },
    refetchInterval: 5 * 60_000,
    staleTime: 2 * 60_000,
    refetchOnWindowFocus: false,
  });
}

const IMPACT_DOT: Record<Impact, string> = { High: 'bg-down', Medium: 'bg-warn', Low: 'bg-mute', Holiday: 'bg-mute' };
const dayLabel = (sec: number) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Phnom_Penh', weekday: 'long', day: 'numeric', month: 'short' }).format(new Date(sec * 1000));

export function untilLabel(seconds: number): string {
  const m = Math.round(Math.abs(seconds) / 60);
  const text = m < 60 ? `${m} min` : `${Math.floor(m / 60)}h ${m % 60}m`;
  return seconds >= 0 ? `in ${text}` : `${text} ago`;
}

const TAB = 'rounded-md px-3 py-1 text-xs font-medium';

export function NewsView() {
  const { data, isLoading, error } = useNews();
  const [impact, setImpact] = useState<'HIGH' | 'MEDIUM' | 'ALL'>('MEDIUM');
  const [currency, setCurrency] = useState<'USD' | 'ALL'>('USD');
  const [topic, setTopic] = useState<'MARKETS' | 'CRYPTO'>('MARKETS');
  const now = Math.floor(Date.now() / 1000);
  // Khmer titles when the member's language is Khmer and a translation exists; the English stays visible beside it.
  const khmer = useAppStore((s) => s.language) === 'km';
  const shown = (x: { title: string; titleKm?: string }) => (khmer && x.titleKm ? x.titleKm : x.title);

  const events = useMemo(() => (data?.events ?? []).filter((e) =>
    (currency === 'ALL' || e.currency === 'USD') &&
    (impact === 'ALL' || e.impact === 'High' || (impact === 'MEDIUM' && e.impact === 'Medium'))), [data?.events, impact, currency]);
  const days = useMemo(() => {
    const groups: Array<{ day: string; items: EconEvent[] }> = [];
    for (const e of events) {
      const day = dayLabel(e.time);
      const last = groups.at(-1);
      if (last && last.day === day) last.items.push(e); else groups.push({ day, items: [e] });
    }
    return groups;
  }, [events]);
  const next = (data?.events ?? []).find((e) => e.impact === 'High' && e.currency === 'USD' && e.time > now);
  const headlines = (data?.headlines ?? []).filter((h) => (topic === 'CRYPTO' ? h.topic === 'crypto' : h.topic !== 'crypto'));

  return (
    <section aria-label="News" className="mx-auto max-w-5xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-semibold">News</h1>
          <p className="text-xs text-mute">This week&apos;s economic releases and market headlines. All times are Cambodia time (UTC+7).</p>
        </div>
      </div>

      {data?.hold && (
        <div role="status" className="flex items-start gap-3 rounded-xl border border-warn/40 bg-warn/10 px-4 py-3 text-sm text-warn">
          <PauseCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>Gold signals are paused for <span className="font-medium">{data.hold.title}</span> at {cambodiaTime(data.hold.time)}. They resume 15 minutes after the release.</p>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="gv-card px-4 py-3">
          <p className="flex items-center gap-1.5 text-[11px] text-mute"><CalendarClock className="h-3.5 w-3.5" /> Next high-impact US release</p>
          {next ? (
            <>
              <p className="mt-1 font-display text-base font-semibold">{shown(next)}</p>
              {khmer && next.titleKm && <p className="text-[11px] text-mute">{next.title}</p>}
              <p className="gv-num mt-0.5 text-xs text-mute">{dayLabel(next.time)} · {cambodiaTime(next.time)} · <span className="text-warn">{untilLabel(next.time - now)}</span></p>
            </>
          ) : <p className="mt-1 text-sm text-mute">{data ? 'None left this week.' : '—'}</p>}
        </div>
        <div className="gv-card px-4 py-3 text-xs leading-relaxed text-mute">
          <p className="text-[11px]">How the desk uses news</p>
          <p className="mt-1">No new gold signal from 30 minutes before a high-impact US release until 15 minutes after it. Before it votes, the AI panel also sees the releases due in the next hours and the latest headlines for that market. Bitcoin signals are not paused.</p>
        </div>
      </div>

      <PreNewsAiCard />

      <div className="gv-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <h2 className="font-display text-sm font-semibold">Economic calendar</h2>
          <div className="flex flex-wrap gap-2">
            <div role="group" aria-label="Currency" className="flex rounded-lg border border-line bg-raised p-0.5">
              {(['USD', 'ALL'] as const).map((c) => <button key={c} type="button" onClick={() => setCurrency(c)} aria-pressed={currency === c} className={`${TAB} ${currency === c ? 'bg-panel text-ink' : 'text-mute'}`}>{c === 'USD' ? 'USD only' : 'All currencies'}</button>)}
            </div>
            <div role="group" aria-label="Impact" className="flex rounded-lg border border-line bg-raised p-0.5">
              {([['HIGH', 'High'], ['MEDIUM', 'High + medium'], ['ALL', 'All']] as const).map(([id, label]) => <button key={id} type="button" onClick={() => setImpact(id)} aria-pressed={impact === id} className={`${TAB} ${impact === id ? 'bg-panel text-ink' : 'text-mute'}`}>{label}</button>)}
            </div>
          </div>
        </div>
        {isLoading && <p className="flex items-center gap-2 px-4 py-6 text-sm text-mute"><Loader2 className="h-4 w-4 animate-spin" /> Loading calendar</p>}
        {error && !data && <p role="alert" className="px-4 py-6 text-sm text-down">Could not load news. Retrying.</p>}
        {data && days.length === 0 && <p className="px-4 py-6 text-sm text-mute">{data.events.length ? 'Nothing matches these filters.' : 'The calendar source is not answering right now. Signals keep running without the news pause.'}</p>}
        {days.map((group) => (
          <div key={group.day}>
            <p className="bg-raised px-4 py-1.5 text-[11px] font-medium text-mute">{group.day}</p>
            <ul className="divide-y divide-line">
              {group.items.map((e) => (
                <li key={e.id} className={`grid grid-cols-[52px_44px_minmax(0,1fr)] items-center gap-2 px-4 py-2 text-sm sm:grid-cols-[52px_44px_minmax(0,1fr)_90px_90px] ${e.time < now ? 'opacity-50' : ''}`}>
                  <span className="gv-num font-mono text-xs text-ink">{cambodiaTime(e.time)}</span>
                  <span className="flex items-center gap-1.5 text-xs text-mute"><span className={`h-2 w-2 rounded-full ${IMPACT_DOT[e.impact]}`} title={`${e.impact} impact`} />{e.currency}</span>
                  <span className="min-w-0 truncate text-ink" title={e.title}>{shown(e)}{khmer && e.titleKm ? <span className="ml-2 text-[11px] text-mute">{e.title}</span> : null}</span>
                  <span className="gv-num hidden text-right text-xs text-mute sm:block">{e.forecast ? `Fcst ${e.forecast}` : ''}</span>
                  <span className="gv-num hidden text-right text-xs text-mute sm:block">{e.previous ? `Prev ${e.previous}` : ''}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
        <p className="border-t border-line px-4 py-2 text-[11px] text-mute">Red is high impact, amber medium. The free calendar gives forecast and previous figures only, not the released number. Source: Forex Factory.</p>
      </div>

      <div className="gv-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <h2 className="flex items-center gap-2 font-display text-sm font-semibold"><Newspaper className="h-4 w-4 text-brand" /> Headlines</h2>
          <div role="group" aria-label="Topic" className="flex rounded-lg border border-line bg-raised p-0.5">
            {([['MARKETS', 'Gold and markets'], ['CRYPTO', 'Crypto']] as const).map(([id, label]) => <button key={id} type="button" onClick={() => setTopic(id)} aria-pressed={topic === id} className={`${TAB} ${topic === id ? 'bg-panel text-ink' : 'text-mute'}`}>{label}</button>)}
          </div>
        </div>
        {data && headlines.length === 0 && <p className="px-4 py-6 text-sm text-mute">No headlines right now.</p>}
        <ul className="divide-y divide-line">
          {headlines.slice(0, 30).map((h) => (
            <li key={h.id}>
              <a href={h.url} target="_blank" rel="noopener noreferrer" className="flex items-start justify-between gap-3 px-4 py-2.5 hover:bg-raised">
                <span className="min-w-0">
                  <span className="block text-sm leading-snug text-ink">{shown(h)}</span>
                  {khmer && h.titleKm && <span className="mt-0.5 block text-[11px] leading-snug text-mute">{h.title}</span>}
                  <span className="mt-0.5 block text-[11px] text-mute">{h.source} · {untilLabel(h.time - now)}</span>
                </span>
                <ExternalLink className="mt-1 h-3.5 w-3.5 shrink-0 text-mute" />
              </a>
            </li>
          ))}
        </ul>
        <p className="border-t border-line px-4 py-2 text-[11px] text-mute">Headlines open at their publisher.{khmer ? ' Khmer titles are machine translations; the English original is shown under each one. A new headline gets its Khmer title about a minute after it first appears.' : ' Set the language to Khmer in Settings to read the titles in Khmer.'} Analysis only, not financial advice.</p>
      </div>
    </section>
  );
}
