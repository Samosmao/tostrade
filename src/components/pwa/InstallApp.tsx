'use client';

import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { Check, Copy, Download, ExternalLink, Share, Smartphone, SquarePlus, X } from 'lucide-react';
import { LogoMark } from '@/components/brand/Logo';

/** Chrome, Edge and Android fire this when the site can be installed; Safari never does. */
type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };

let deferred: InstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const snapshot = () => `${deferred ? 1 : 0}${installed ? 1 : 0}`;

/** Closing the popup hides it for a week; the Settings card stays available. */
const DISMISS_KEY = 'tostrade_install_dismissed_v1';
const DISMISS_MS = 7 * 24 * 60 * 60 * 1000;

/** Mounted once in the root layout: registers the service worker and keeps the install prompt for later. */
export function PwaRegister() {
  useEffect(() => {
    const onPrompt = (event: Event) => { event.preventDefault(); deferred = event as InstallPromptEvent; emit(); };
    const onInstalled = () => { deferred = null; installed = true; emit(); };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }
    // An app added to the Home Screen stays in memory for days and never reloads by itself.
    // When it comes back to the front (or every few minutes), ask the server which build it runs;
    // after a deploy the build differs and the app reloads to the new version.
    let lastCheck = 0;
    const checkForUpdate = async (resumed: boolean) => {
      if (process.env.NODE_ENV !== 'production' || Date.now() - lastCheck < 30_000) return;
      lastCheck = Date.now();
      try {
        const res = await fetch('/api/version', { cache: 'no-store' });
        const { build } = (await res.json()) as { build?: string };
        if (!build || build === process.env.TOS_BUILD) return;
        // Guard against a reload loop if the server and page somehow disagree for long.
        const key = `tos-reloaded-${build}`;
        if (sessionStorage.getItem(key)) return;
        const typing = document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement;
        if (!resumed && typing) return;
        sessionStorage.setItem(key, '1');
        await navigator.serviceWorker?.getRegistration().then((r) => r?.update()).catch(() => undefined);
        // The app page kept on the phone is the old one: replace it first, so the reload opens the new version.
        await caches.open('tos-trade-shell-v2').then((c) => c.add(new Request('/app', { cache: 'reload' }))).catch(() => undefined);
        window.location.reload();
      } catch {
        /* offline: try again later */
      }
    };
    const onVisible = () => { if (document.visibilityState === 'visible') void checkForUpdate(true); };
    const onFocus = () => void checkForUpdate(true);
    const timer = window.setInterval(() => void checkForUpdate(false), 5 * 60_000);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    window.addEventListener('pageshow', onFocus);
    void checkForUpdate(true);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pageshow', onFocus);
      window.clearInterval(timer);
    };
  }, []);
  return null;
}

/**
 * Where the visitor is, as far as the browser tells us.
 * - inApp: opened inside Facebook, Messenger, Telegram and the like. Those cannot install anything.
 * - shareAt: where the Share button sits, so the arrow can point at it.
 * - newSafari: Safari 26 and later, where Share may sit behind the "···" button.
 */
type Device = {
  kind: 'unknown' | 'standalone' | 'ios' | 'other';
  android: boolean;
  inApp: boolean;
  shareAt: 'bottom' | 'top' | 'menu';
  newSafari: boolean;
};

const UNKNOWN: Device = { kind: 'unknown', android: false, inApp: false, shareAt: 'menu', newSafari: false };

export function detectDevice(ua: string, platform: string, touchPoints: number, standalone: boolean): Device {
  const iphone = /iphone|ipod/i.test(ua);
  const ipad = /ipad/i.test(ua) || (platform === 'MacIntel' && touchPoints > 1);
  const ios = iphone || ipad;
  const android = /android/i.test(ua);
  const namedApp = /FBAN|FBAV|FB_IAB|FBIOS|Instagram|Line\/|MicroMessenger|TikTok|musical_ly|Telegram|Snapchat|Twitter/i.test(ua);
  // On iOS every real browser says "Safari/"; an app's built-in web view does not.
  const inApp = namedApp || (ios && !/Safari\//.test(ua));
  const otherIosBrowser = /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/i.test(ua);
  const version = Number(/Version\/(\d+)/.exec(ua)?.[1] ?? 0);
  return {
    kind: standalone ? 'standalone' : ios ? 'ios' : 'other',
    android,
    inApp,
    shareAt: !ios ? 'menu' : ipad || /CriOS|EdgiOS/i.test(ua) ? 'top' : otherIosBrowser ? 'menu' : 'bottom',
    newSafari: ios && !otherIosBrowser && version >= 26,
  };
}

function useInstall() {
  const state = useSyncExternalStore(subscribe, snapshot, () => '00');
  const [device, setDevice] = useState<Device>(UNKNOWN);
  useEffect(() => {
    const nav = navigator as Navigator & { standalone?: boolean };
    const standalone = window.matchMedia('(display-mode: standalone)').matches || nav.standalone === true;
    setDevice(detectDevice(nav.userAgent, nav.platform, nav.maxTouchPoints, standalone));
  }, []);
  const canPrompt = state[0] === '1';
  const done = state[1] === '1' || device.kind === 'standalone';
  const install = async () => {
    const event = deferred;
    if (!event) return;
    await event.prompt();
    const choice = await event.userChoice.catch(() => null);
    deferred = null;
    if (choice?.outcome === 'accepted') installed = true;
    emit();
  };
  return { device, canPrompt, done, install };
}

/** Looks like the real row in the iPhone share sheet, so it is easy to spot. */
function ShareSheetRow() {
  return (
    <span className="inline-flex items-center gap-2 rounded-lg border border-line bg-raised px-2.5 py-1 text-[11px] font-medium text-ink">
      Add to Home Screen <SquarePlus className="h-3.5 w-3.5 text-mute" />
    </span>
  );
}

function ShareIcon() {
  return <span className="inline-grid h-6 w-6 place-items-center rounded-md border border-line bg-raised align-middle"><Share className="h-3.5 w-3.5 text-brand" /></span>;
}

function Num({ n }: { n: number }) {
  return <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-brand/15 text-[11px] font-semibold text-brand">{n}</span>;
}

/** iPhone and iPad: three taps, written in Khmer. The menu names stay in English because that is what the phone shows. */
function IosSteps({ device }: { device: Device }) {
  const where = device.shareAt === 'top' ? 'នៅខាងលើ' : device.shareAt === 'bottom' ? 'នៅរបារខាងក្រោម' : 'ក្នុង menu របស់ browser';
  return (
    <ol className="space-y-2 text-xs leading-relaxed text-mute">
      <li className="flex items-center gap-2">
        <Num n={1} />
        <span>
          ចុច <ShareIcon /> <span className="text-ink">Share</span> {where}
          {device.newSafari && <span> (បើមិនឃើញ ចុច <span className="text-ink">···</span> មុន)</span>}
        </span>
      </li>
      <li className="flex items-center gap-2"><Num n={2} /><span className="flex flex-wrap items-center gap-1.5">ជ្រើស <ShareSheetRow /></span></li>
      <li className="flex items-center gap-2"><Num n={3} /><span>ចុច <span className="text-ink">Add</span> នៅខាងលើស្ដាំ</span></li>
    </ol>
  );
}

/** Inside Facebook, Messenger, Telegram and similar: nothing can be installed there, so send the visitor to a real browser first. */
function OpenInBrowser({ device }: { device: Device }) {
  const [copied, setCopied] = useState(false);
  const browser = device.kind === 'ios' ? 'Safari' : 'Chrome';
  const open = () => {
    const { host, pathname } = window.location;
    window.location.href = device.kind === 'ios'
      ? `x-safari-https://${host}${pathname}`
      : `intent://${host}${pathname}#Intent;scheme=https;package=com.android.chrome;end`;
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(window.location.origin); setCopied(true); setTimeout(() => setCopied(false), 2500); } catch { /* blocked by the app */ }
  };
  return (
    <div className="space-y-2.5">
      <p className="text-xs leading-relaxed text-mute">
        អ្នកកំពុងបើកក្នុង app ផ្សេង (Facebook, Telegram…)។ ទីនេះ install មិនបានទេ។ សូមបើកក្នុង <span className="text-ink">{browser}</span> សិន។
      </p>
      <div className="flex gap-2">
        <button type="button" onClick={open} className="gv-btn gv-btn-light h-10 flex-1 text-sm"><ExternalLink className="h-4 w-4" /> បើកក្នុង {browser}</button>
        <button type="button" onClick={() => void copy()} className="gv-btn gv-btn-ghost h-10 px-3 text-sm">
          {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {copied ? 'Copied' : 'Copy link'}
        </button>
      </div>
      <p className="text-[11px] leading-relaxed text-mute">បើប៊ូតុងមិនដើរ៖ ចុច <span className="text-ink">···</span> រួចជ្រើស <span className="text-ink">Open in {browser}</span> ឬ paste link ក្នុង {browser}។</p>
    </div>
  );
}

function Steps({ device }: { device: Device }) {
  if (device.inApp) return <OpenInBrowser device={device} />;
  if (device.kind === 'ios') return <IosSteps device={device} />;
  return (
    <p className="text-xs leading-relaxed text-mute">
      Open your browser menu and choose <span className="text-ink">Install app</span> or <span className="text-ink">Add to Home screen</span>. Chrome and Edge show it best.
    </p>
  );
}

/**
 * One small card at the bottom of the screen, shown until the app is installed or the visitor closes it.
 * Android, Chrome and Edge get an Install button. iPhone has no install button for websites, so the card says
 * where to tap in one line. Inside another app's browser the button opens the real browser instead.
 */
export function InstallBanner() {
  const { device, canPrompt, done, install } = useInstall();
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    let dismissed = false;
    try {
      const at = Number(localStorage.getItem(DISMISS_KEY) ?? 0);
      dismissed = at > 0 && Date.now() - at < DISMISS_MS;
    } catch { /* private mode */ }
    if (dismissed) return;
    // A short wait so it does not compete with the page loading.
    const timer = setTimeout(() => setHidden(false), 1200);
    return () => clearTimeout(timer);
  }, []);
  const close = () => {
    setHidden(true);
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch { /* private mode */ }
  };
  const ios = device.kind === 'ios';
  const oneTap = canPrompt && !device.inApp;
  if (hidden || done || device.kind === 'unknown' || (!oneTap && !ios && !device.inApp)) return null;
  const browser = ios ? 'Safari' : 'Chrome';
  const openBrowser = () => {
    const { host, pathname } = window.location;
    window.location.href = ios ? `x-safari-https://${host}${pathname}` : `intent://${host}${pathname}#Intent;scheme=https;package=com.android.chrome;end`;
  };
  return (
    <div role="dialog" aria-label="Install Tos Trade" className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+4.25rem)] z-50 px-3 md:bottom-4">
      <div className="mx-auto flex max-w-md items-center gap-3 rounded-2xl border border-line bg-panel/95 p-3 shadow-lg shadow-black/50 backdrop-blur md:ml-auto md:mr-0">
        <LogoMark className="h-11 w-11 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold leading-tight text-ink">Install Tos Trade</p>
          <p className="mt-0.5 text-[11px] leading-tight text-mute">
            {device.inApp ? `Open in ${browser} to install`
              : oneTap ? 'Add to your home screen for faster access'
              : <>Tap <span className="text-brand">Share</span>, then &quot;Add to Home Screen&quot;</>}
          </p>
        </div>
        {device.inApp ? (
          <button type="button" onClick={openBrowser} className="gv-btn gv-btn-light h-9 shrink-0 px-4 text-xs">Open</button>
        ) : oneTap ? (
          <button type="button" onClick={() => void install()} className="gv-btn gv-btn-light h-9 shrink-0 px-4 text-xs">Install</button>
        ) : null}
        <button type="button" onClick={close} aria-label="Close" className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-mute hover:text-ink"><X className="h-4 w-4" /></button>
      </div>
    </div>
  );
}

/** Settings card: install Tos Trade on this phone or computer. */
export function InstallAppCard() {
  const { device, canPrompt, done, install } = useInstall();
  const oneTap = canPrompt && !device.inApp;
  return (
    <div className="gv-card px-5 py-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
          <div>
            <h2 className="text-sm font-medium text-ink">Install the app</h2>
            <p className="mt-0.5 text-xs text-mute">Put Tos Trade on your home screen. It opens full screen, like an app from the store.</p>
          </div>
        </div>
        {done ? (
          <span className="gv-chip gv-chip-mute shrink-0">Installed</span>
        ) : oneTap ? (
          <button type="button" onClick={() => void install()} className="gv-btn gv-btn-light h-9 shrink-0 px-3 text-xs"><Download className="h-3.5 w-3.5" /> Install</button>
        ) : null}
      </div>
      {!done && !oneTap && device.kind !== 'unknown' && <div className="mt-3 border-t border-line pt-3"><Steps device={device} /></div>}
    </div>
  );
}

/** Login screen: a small install line, hidden once the app is installed. */
export function InstallAppHint() {
  const { device, canPrompt, done, install } = useInstall();
  const [open, setOpen] = useState(false);
  const oneTap = canPrompt && !device.inApp;
  if (done || device.kind === 'unknown') return null;
  return (
    <div className="mt-4 text-sm">
      <button type="button" onClick={() => (oneTap ? void install() : setOpen((v) => !v))} aria-expanded={oneTap ? undefined : open}
        className="inline-flex items-center gap-2 font-medium text-brand hover:underline">
        <Download className="h-4 w-4" /> Install the Tos Trade app
      </button>
      {open && !oneTap && <div className="mt-2 rounded-xl border border-line bg-panel px-4 py-3"><Steps device={device} /></div>}
    </div>
  );
}
