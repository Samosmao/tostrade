'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Bell, BellOff, Loader2, Send } from 'lucide-react';

type State = 'loading' | 'unsupported' | 'needs-install' | 'blocked' | 'off' | 'on';

/** The browser wants the server's public key as bytes. */
function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

async function call(payload: Record<string, unknown>) {
  const res = await fetch('/api/push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  const json = (await res.json().catch(() => null)) as { error?: string; sent?: number } | null;
  if (!res.ok) throw new Error(json?.error ?? 'Request failed.');
  return json;
}

/** Settings card: get a notification on this device when a new signal is confirmed. */
export function NotificationsCard() {
  const [state, setState] = useState<State>('loading');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const refresh = useCallback(async () => {
    const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    if (!supported) {
      const nav = navigator as Navigator & { standalone?: boolean };
      const ios = /iphone|ipad|ipod/i.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
      // iPhone only allows notifications from the app on the Home Screen, not from a browser tab.
      setState(ios && nav.standalone !== true ? 'needs-install' : 'unsupported');
      return;
    }
    if (Notification.permission === 'denied') { setState('blocked'); return; }
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    setState(sub && Notification.permission === 'granted' ? 'on' : 'off');
  }, []);
  useEffect(() => { void refresh().catch(() => setState('unsupported')); }, [refresh]);

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setNote('');
    try { await task(); } catch (err) { setNote(err instanceof Error ? err.message : 'Something went wrong.'); } finally { setBusy(false); void refresh().catch(() => undefined); }
  }

  const turnOn = () => run(async () => {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') throw new Error('Notifications were not allowed on this device.');
    const res = await fetch('/api/push', { cache: 'no-store' });
    const info = (await res.json().catch(() => null)) as { publicKey?: string; error?: string } | null;
    if (!res.ok || !info?.publicKey) throw new Error(info?.error ?? 'Notifications are not available right now.');
    const reg = await navigator.serviceWorker.ready;
    const old = await reg.pushManager.getSubscription();
    // A subscription made with an older server key cannot be reused.
    if (old) await old.unsubscribe().catch(() => undefined);
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(info.publicKey) });
    await call({ action: 'subscribe', subscription: sub.toJSON() });
    setNote('Notifications are on for this device.');
  });

  const turnOff = () => run(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (sub) {
      await call({ action: 'unsubscribe', endpoint: sub.endpoint }).catch(() => undefined);
      await sub.unsubscribe();
    }
    setNote('Notifications are off for this device.');
  });

  const test = () => run(async () => { await call({ action: 'test' }); setNote('Test sent. It should arrive in a few seconds.'); });

  const hint: Record<State, string> = {
    loading: '',
    unsupported: 'This browser cannot show notifications. Use Chrome, Edge or the installed app.',
    'needs-install': 'On iPhone, install the app first (Install the app, above), open it from the Home Screen, then turn this on.',
    blocked: 'Notifications are blocked for this site. Allow them in your browser or phone settings, then come back.',
    off: 'Get a notification on this device when a new signal is confirmed, even when the app is closed.',
    on: 'This device gets a notification for every new signal.',
  };

  return (
    <div className="gv-card px-5 py-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          {state === 'on' ? <Bell className="mt-0.5 h-4 w-4 shrink-0 text-brand" /> : <BellOff className="mt-0.5 h-4 w-4 shrink-0 text-mute" />}
          <div>
            <h2 className="text-sm font-medium text-ink">Signal notifications</h2>
            <p className="mt-0.5 text-xs leading-relaxed text-mute">{hint[state]}</p>
          </div>
        </div>
        {state === 'off' && (
          <button type="button" disabled={busy} onClick={() => void turnOn()} className="gv-btn gv-btn-light h-9 shrink-0 px-3 text-xs">
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Bell className="h-3.5 w-3.5" />} Turn on
          </button>
        )}
        {state === 'on' && <span className="gv-chip gv-chip-mute shrink-0">On</span>}
      </div>
      {state === 'on' && (
        <div className="mt-3 flex gap-2 border-t border-line pt-3">
          <button type="button" disabled={busy} onClick={() => void test()} className="gv-btn gv-btn-ghost h-8 px-3 text-xs">
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />} Send test
          </button>
          <button type="button" disabled={busy} onClick={() => void turnOff()} className="gv-btn gv-btn-ghost h-8 px-3 text-xs"><BellOff className="h-3.5 w-3.5" /> Turn off</button>
        </div>
      )}
      {note && <p role="status" className="mt-2 text-xs text-mute">{note}</p>}
    </div>
  );
}
