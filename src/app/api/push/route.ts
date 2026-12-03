import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db/prisma';
import { pushPublicKey, pushToUser } from '@/lib/push/push';
import { isPushEndpoint } from '@/lib/push/pushLogic';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { checkRateLimit, getClientIp } from '@/lib/security/rateLimit';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';

/**
 * A member turns signal notifications on or off for the device they are using.
 * GET returns the public key the browser needs to subscribe. POST subscribes, unsubscribes or sends a test
 * to the member's own devices. Endpoints are accepted only from the real push services.
 */

const MAX_DEVICES = 10;

const Body = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('subscribe'),
    subscription: z.object({
      endpoint: z.string().min(20).max(1000),
      keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }),
    }),
  }),
  z.object({ action: z.literal('unsubscribe'), endpoint: z.string().min(20).max(1000) }),
  z.object({ action: z.literal('test') }),
]);

export async function GET(req: NextRequest) {
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  try {
    const [publicKey, devices] = await Promise.all([pushPublicKey(), prisma.pushSubscription.count({ where: { userId: actor.user.id } })]);
    return NextResponse.json({ publicKey, devices });
  } catch {
    return NextResponse.json({ error: 'Notifications are not available right now.' }, { status: 503 });
  }
}

export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) return NextResponse.json({ error: 'CSRF origin verification failed.' }, { status: 403 });
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  const rl = checkRateLimit(`${getClientIp(req)}:${actor.user.id}`, 'AI_ANALYSIS');
  if (!rl.allowed) return NextResponse.json({ error: 'Too many attempts. Wait a moment and try again.' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } });
  const body = await parseSafeJsonBody(req, 4096);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
  const parsed = Body.safeParse(body.data);
  if (!parsed.success) return NextResponse.json({ error: 'Request not understood.' }, { status: 400 });
  const input = parsed.data;
  const userId = actor.user.id;

  if (input.action === 'subscribe') {
    const { endpoint, keys } = input.subscription;
    if (!isPushEndpoint(endpoint)) return NextResponse.json({ error: 'This browser is not supported for notifications.' }, { status: 400 });
    const existing = await prisma.pushSubscription.findUnique({ where: { endpoint }, select: { id: true } });
    if (!existing && (await prisma.pushSubscription.count({ where: { userId } })) >= MAX_DEVICES) {
      return NextResponse.json({ error: `You already have ${MAX_DEVICES} devices. Turn one off first.` }, { status: 400 });
    }
    const userAgent = (req.headers.get('user-agent') ?? '').slice(0, 200);
    // A device belongs to whoever signed in on it last.
    await prisma.pushSubscription.upsert({
      where: { endpoint },
      create: { userId, endpoint, p256dh: keys.p256dh, auth: keys.auth, userAgent },
      update: { userId, p256dh: keys.p256dh, auth: keys.auth, userAgent },
    });
    return NextResponse.json({ ok: true, devices: await prisma.pushSubscription.count({ where: { userId } }) });
  }

  if (input.action === 'unsubscribe') {
    await prisma.pushSubscription.deleteMany({ where: { endpoint: input.endpoint, userId } });
    return NextResponse.json({ ok: true, devices: await prisma.pushSubscription.count({ where: { userId } }) });
  }

  try {
    const result = await pushToUser(userId, { title: 'Tos Trade', body: 'Notifications are on. New signals will arrive like this.', url: '/app', tag: 'test' });
    if (!result.sent) return NextResponse.json({ error: 'No device received it. Turn notifications off and on again on this device.' }, { status: 409 });
    return NextResponse.json({ ok: true, sent: result.sent });
  } catch {
    return NextResponse.json({ error: 'The test could not be sent.' }, { status: 502 });
  }
}
