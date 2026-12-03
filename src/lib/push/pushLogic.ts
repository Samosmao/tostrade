/** Pure parts of push notifications: which endpoints are accepted and what a signal notification says. */

/** Only the real push services. A subscription endpoint is a URL this server will POST to, so it must not be arbitrary. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/];

export function isPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try { url = new URL(endpoint); } catch { return false; }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return false;
  return PUSH_HOSTS.some((re) => re.test(url.hostname.toLowerCase()));
}

export interface PushMessage { title: string; body: string; url: string; tag: string }

const price = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function signalMessage(s: { id: string; code: string; timeframe: string; direction: string; entry: number; stopLoss: number; tp1: number; tp2: number }): PushMessage {
  return {
    title: `${s.direction} ${s.code} · ${s.timeframe}`,
    body: `Entry ${price(s.entry)} · SL ${price(s.stopLoss)} · TP1 ${price(s.tp1)} · TP2 ${price(s.tp2)}`,
    url: '/app',
    tag: `signal-${s.id}`,
  };
}
