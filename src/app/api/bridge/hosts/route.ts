import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { generateBridgeCredentials } from '@/lib/bridge/bridgeAuth';
import { prisma } from '@/lib/db/prisma';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';

const CreateHostSchema = z.object({
  accountId: z.string().min(1),
  name: z.string().min(2).max(64),
  hostType: z.enum(['WINDOWS_VPS', 'WINDOWS_PC']),
  activateNow: z.boolean().default(true),
});

export async function GET(req: NextRequest) {
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });

  const accounts = await prisma.tradingAccount.findMany({
    where: { userId: actor.user.id },
    include: {
      bridgeHosts: {
        select: {
          id: true,
          name: true,
          hostType: true,
          isActive: true,
          lastSeenAt: true,
          lastTerminalBuild: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      },
    },
  });
  return NextResponse.json({ accounts });
}

export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) {
    return NextResponse.json({ error: 'CSRF origin verification failed.' }, { status: 403 });
  }
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });

  const body = await parseSafeJsonBody(req, 8192);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });

  const parsed = CreateHostSchema.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid bridge host payload.', details: parsed.error.flatten() }, { status: 400 });
  }

  const account = await prisma.tradingAccount.findFirst({
    where: { id: parsed.data.accountId, userId: actor.user.id },
  });
  if (!account) return NextResponse.json({ error: 'Trading account not found.' }, { status: 404 });
  if (account.accountMode !== 'DEMO' || account.liveExecutionEnabled) {
    return NextResponse.json({ error: 'Bridge pairing is restricted to DEMO accounts.' }, { status: 403 });
  }

  const creds = generateBridgeCredentials();
  const host = await prisma.bridgeHost.create({
    data: {
      accountId: account.id,
      name: parsed.data.name,
      hostType: parsed.data.hostType,
      tokenHash: creds.tokenHash,
      hmacSecretEnc: creds.hmacSecretEnc,
      isActive: true,
    },
  });

  if (parsed.data.activateNow) {
    await prisma.tradingAccount.update({
      where: { id: account.id },
      data: { activeBridgeHostId: host.id },
    });
  }

  // Credentials are returned ONCE at creation time; never stored in plaintext.
  return NextResponse.json(
    {
      host: {
        id: host.id,
        name: host.name,
        hostType: host.hostType,
        activated: parsed.data.activateNow,
      },
      credentials: {
        bearerToken: creds.rawToken,
        hmacSecret: creds.rawHmacSecret,
      },
    },
    { status: 201 }
  );
}
