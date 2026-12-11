import webpush from 'web-push';
import { prisma } from '@/lib/db/prisma';
import { decryptSecret, encryptSecret } from '@/lib/security/encryption';
import { isPushEndpoint, signalMessage, type PushMessage } from './pushLogic';

/**
 * Web push to members' phones and browsers. No Apple or Google account is needed: the server signs each
 * message with its own key pair (VAPID). The pair is made once, on first use, and kept in the database with
 * the private half AES-256-GCM encrypted. It is never logged or sent to a browser.
 */

const SUBJECT = 'https://tostrade.annoymous.com';
const root = globalThis as typeof globalThis & { goldvisionPush?: { keys: { publicKey: string; privateKey: string } | null } };
const rt = (root.goldvisionPush ??= { keys: null });

async function vapid() {
  if (rt.keys) return rt.keys;
  let row = await prisma.pushConfig.findUnique({ where: { id: 'default' } });
  if (!row) {
    const made = webpush.generateVAPIDKeys();
    // Main and standby may both get here at once: whoever loses the insert reads the winner's keys.
    row = await prisma.pushConfig.create({ data: { id: 'default', publicKey: made.publicKey, encryptedPrivateKey: encryptSecret(made.privateKey).encryptedValue } })
      .catch(() => prisma.pushConfig.findUnique({ where: { id: 'default' } }));
  }
  if (!row) throw new Error('Push keys are not available.');
  rt.keys = { publicKey: row.publicKey, privateKey: decryptSecret(row.encryptedPrivateKey) };
  return rt.keys;
}

export const pushPublicKey = async () => (await vapid()).publicKey;

type Sub = { id: string; endpoint: string; p256dh: string; auth: string };

async function deliver(subs: Sub[], message: PushMessage): Promise<{ sent: number; removed: number }> {
  if (!subs.length) return { sent: 0, removed: 0 };
  const keys = await vapid();
  const payload = JSON.stringify(message);
  const ok: string[] = [];
  const gone: string[] = [];
  for (let i = 0; i < subs.length; i += 20) {
    await Promise.all(subs.slice(i, i + 20).map(async (s) => {
      if (!isPushEndpoint(s.endpoint)) { gone.push(s.id); return; }
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload,
          { vapidDetails: { subject: SUBJECT, publicKey: keys.publicKey, privateKey: keys.privateKey }, TTL: 900, urgency: 'high', timeout: 10_000 });
        ok.push(s.id);
      } catch (err) {
        // 404 and 410 mean the device unsubscribed or the app was removed.
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) gone.push(s.id);
      }
    }));
  }
  if (ok.length) await prisma.pushSubscription.updateMany({ where: { id: { in: ok } }, data: { lastOkAt: new Date() } }).catch(() => null);
  if (gone.length) await prisma.pushSubscription.deleteMany({ where: { id: { in: gone } } }).catch(() => null);
  return { sent: ok.length, removed: gone.length };
}

const PICK = { id: true, endpoint: true, p256dh: true, auth: true } as const;

/** To every active member who turned notifications on. */
export async function pushToAll(message: PushMessage) {
  const subs = await prisma.pushSubscription.findMany({ where: { user: { status: 'ACTIVE' } }, select: PICK });
  return deliver(subs, message);
}

export async function pushToUser(userId: string, message: PushMessage) {
  const subs = await prisma.pushSubscription.findMany({ where: { userId }, select: PICK });
  return deliver(subs, message);
}

/** Called by the scanner for each new signal. Never throws: a push problem must not affect the signal. */
export async function pushSignal(signal: Parameters<typeof signalMessage>[0]): Promise<void> {
  try {
    const result = await pushToAll(signalMessage(signal));
    if (result.sent || result.removed) console.log(`[Push] signal ${signal.direction} ${signal.code}: sent to ${result.sent} device(s)${result.removed ? `, removed ${result.removed} dead` : ''}`);
  } catch (err) {
    console.warn(`[Push] signal not sent: ${err instanceof Error ? err.message.slice(0, 120) : 'error'}`);
  }
}

/** Called automatically at T-3m (Pre-News) and T+5m (Post-News Confirmation) for High-Impact USD news. */
export async function pushPreNewsResearch(r: {
  eventId: string;
  eventTitle: string;
  symbol: string;
  direction: string;
  confidence: number;
  biasLabel: string;
  entry: number | null;
  stopLoss: number | null;
  tp1: number | null;
  phase?: 'PRE_NEWS' | 'POST_NEWS';
}): Promise<void> {
  try {
    const isPost = r.phase === 'POST_NEWS';
    const levels = r.entry != null && r.stopLoss != null && r.tp1 != null
      ? ` · Entry ${r.entry.toFixed(2)} · SL ${r.stopLoss.toFixed(2)} · TP1 ${r.tp1.toFixed(2)}`
      : ` · ${r.biasLabel}`;
    const result = await pushToAll({
      title: isPost
        ? `Post-News Confirm ${r.symbol} (T+5m): ${r.direction} (${r.confidence}%)`
        : `Pre-News AI ${r.symbol} (T-3m): ${r.direction} (${r.confidence}%)`,
      body: `${isPost ? 'T+5m' : 'T-3m'} ${r.eventTitle}${levels}`,
      url: '/app',
      tag: `${isPost ? 'postnews' : 'prenews'}-${r.symbol}-${r.eventId}`,
    });
    console.log(`[Push] ${isPost ? 'post-news T+5m' : 'pre-news T-3m'} ${r.direction} ${r.symbol} (${r.eventTitle}): sent to ${result.sent} device(s)`);
  } catch (err) {
    console.warn(`[Push] news-ai not sent: ${err instanceof Error ? err.message.slice(0, 120) : 'error'}`);
  }
}
