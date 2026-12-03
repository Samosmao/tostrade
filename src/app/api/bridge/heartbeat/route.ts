import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticateBridgeRequest } from '@/lib/bridge/bridgeAuth';
import { prisma } from '@/lib/db/prisma';

const HeartbeatSchema = z.object({
  bridgeVersion: z.string().min(1).max(64),
  terminalBuild: z.string().max(64).optional(),
  accountMode: z.enum(['DEMO', 'LIVE']),
  balance: z.number().nonnegative().finite(),
  equity: z.number().nonnegative().finite(),
  margin: z.number().nonnegative().finite(),
  freeMargin: z.number().finite(),
  leverage: z.number().int().positive().optional(),
  contractSize: z.number().positive().optional(),
  volumeMin: z.number().positive().optional(),
  volumeMax: z.number().positive().optional(),
  volumeStep: z.number().positive().optional(),
  bid: z.number().positive().finite(),
  ask: z.number().positive().finite(),
  spreadPoints: z.number().nonnegative().finite(),
  latencyMs: z.number().int().nonnegative().optional(),
});

export async function POST(req: NextRequest) {
  const auth = await authenticateBridgeRequest(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(auth.context.rawBody || '{}');
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
  }

  const parsed = HeartbeatSchema.safeParse(parsedBody);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid heartbeat payload.', details: parsed.error.flatten() }, { status: 400 });
  }

  const d = parsed.data;
  if (d.accountMode !== 'DEMO') {
    await prisma.executionEvent.create({
      data: {
        accountId: auth.context.account.id,
        eventType: 'BRIDGE_LIVE_ACCOUNT_BLOCKED',
        payloadJson: JSON.stringify({ bridgeHostId: auth.context.bridgeHostId, reportedMode: d.accountMode }),
      },
    });
    return NextResponse.json(
      { error: 'LIVE account detected on MT5 terminal. Real-money trading is strictly prohibited.' },
      { status: 403 }
    );
  }

  const now = new Date();
  await prisma.$transaction([
    prisma.tradingAccount.update({
      where: { id: auth.context.account.id },
      data: {
        balance: d.balance,
        equity: d.equity,
        margin: d.margin,
        freeMargin: d.freeMargin,
        ...(d.leverage ? { leverage: d.leverage } : {}),
        ...(d.contractSize ? { contractSize: d.contractSize } : {}),
        ...(d.volumeMin ? { volumeMin: d.volumeMin } : {}),
        ...(d.volumeMax ? { volumeMax: d.volumeMax } : {}),
        ...(d.volumeStep ? { volumeStep: d.volumeStep } : {}),
        lastSyncedAt: now,
      },
    }),
    prisma.bridgeHost.update({
      where: { id: auth.context.bridgeHostId },
      data: {
        lastSeenAt: now,
        ...(d.terminalBuild ? { lastTerminalBuild: d.terminalBuild } : {}),
      },
    }),
    prisma.bridgeHeartbeat.create({
      data: {
        accountId: auth.context.account.id,
        bridgeHostId: auth.context.bridgeHostId,
        bridgeVersion: d.bridgeVersion,
        terminalBuild: d.terminalBuild,
        accountMode: 'DEMO',
        bid: d.bid,
        ask: d.ask,
        spreadPoints: d.spreadPoints,
        latencyMs: d.latencyMs,
      },
    }),
  ]);

  return NextResponse.json({ ok: true, serverTimeUtc: now.toISOString(), accountMode: 'DEMO' });
}
