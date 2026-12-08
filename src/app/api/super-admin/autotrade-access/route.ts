import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { DEFAULT_DAILY_LOSS_PCT, DEFAULT_MAX_LOT, MAX_LOT_CEILING, toAccess } from '@/lib/autotradeAccess';
import { prisma } from '@/lib/db/prisma';
import { writeAuditLog } from '@/lib/security/audit';
import { requirePermission } from '@/lib/security/auth';
import { getClientIp } from '@/lib/security/rateLimit';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';

/** Super admin only: who may auto trade (nobody, demo, or demo and real) and each member's limits. */

async function superAdmin(req: NextRequest) {
  const auth = await requirePermission(req, 'MANAGE_SYSTEM_SETTINGS');
  if (!auth.ok) return { error: NextResponse.json({ error: auth.error }, { status: auth.status }) };
  if (auth.actor.user.role !== 'SUPER_ADMIN') return { error: NextResponse.json({ error: 'Only the super admin can change auto trade access.' }, { status: 403 }) };
  return { actor: auth.actor.user };
}

async function view() {
  const users = await prisma.user.findMany({
    orderBy: [{ role: 'asc' }, { createdAt: 'asc' }], take: 500,
    select: { id: true, fullName: true, email: true, role: true, status: true, autoTradeAccess: true, autoTradeMaxLot: true, autoTradeDailyLossPct: true,
      tradingAccounts: { orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }], take: 1, select: { id: true, accountNumber: true, serverName: true, accountMode: true, liveExecutionEnabled: true } } },
  });
  const ids = users.flatMap((u) => u.tradingAccounts.map((a) => a.id));
  const settings = ids.length ? await prisma.autoTradeSetting.findMany({ where: { accountId: { in: ids } }, select: { accountId: true, mode: true, lastSeenAt: true, riskAcceptedAt: true } }) : [];
  const now = Date.now();
  return {
    limits: { maxLotCeiling: MAX_LOT_CEILING, defaultMaxLot: DEFAULT_MAX_LOT, defaultDailyLossPct: DEFAULT_DAILY_LOSS_PCT },
    users: users.map((u) => {
      const account = u.tradingAccounts[0];
      const setting = account ? settings.find((s) => s.accountId === account.id) : undefined;
      return {
        id: u.id, name: u.fullName, email: u.email, role: u.role, active: u.status === 'ACTIVE',
        access: toAccess(u.autoTradeAccess), maxLot: u.autoTradeMaxLot, dailyLossPct: u.autoTradeDailyLossPct,
        account: account ? { number: account.accountNumber, server: account.serverName, mode: account.accountMode, realPermitted: account.liveExecutionEnabled,
          autoOn: setting?.mode === 'AUTO', online: Boolean(setting?.lastSeenAt && now - setting.lastSeenAt.getTime() < 20_000), riskAccepted: Boolean(setting?.riskAcceptedAt) } : null,
      };
    }),
  };
}

export async function GET(req: NextRequest) {
  const a = await superAdmin(req);
  if (a.error) return a.error;
  return NextResponse.json(await view(), { headers: { 'Cache-Control': 'no-store' } });
}

const Body = z.object({
  userId: z.string().min(1).max(64),
  access: z.enum(['NONE', 'DEMO', 'LIVE']),
  maxLot: z.number().min(0.01).max(MAX_LOT_CEILING),
  dailyLossPct: z.number().min(0.5).max(50),
});

export async function PUT(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) return NextResponse.json({ error: 'CSRF origin check failed.' }, { status: 403 });
  const a = await superAdmin(req);
  if (a.error) return a.error;
  const body = await parseSafeJsonBody(req, 4096);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
  const parsed = Body.safeParse(body.data);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request.' }, { status: 400 });
  const { userId, access, maxLot, dailyLossPct } = parsed.data;
  const target = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, autoTradeAccess: true } });
  if (!target) return NextResponse.json({ error: 'Member not found.' }, { status: 404 });

  await prisma.user.update({ where: { id: userId }, data: { autoTradeAccess: access, autoTradeMaxLot: Math.round(maxLot * 100) / 100, autoTradeDailyLossPct: dailyLossPct } });
  const accounts = await prisma.tradingAccount.findMany({ where: { userId }, select: { id: true, accountMode: true } });
  const accountIds = accounts.map((x) => x.id);
  if (access === 'NONE' && accountIds.length) {
    // Access taken away: no new trades and nothing left waiting. Open trades keep their own stop and target in MT5.
    await prisma.autoTradeSetting.updateMany({ where: { accountId: { in: accountIds } }, data: { mode: 'OFF' } });
    await prisma.autoTradeOrder.updateMany({ where: { accountId: { in: accountIds }, status: 'QUEUED' }, data: { status: 'EXPIRED', note: 'Auto trade access was removed by the admin.' } });
  }
  if (access !== 'LIVE') {
    const real = accounts.filter((x) => x.accountMode === 'LIVE').map((x) => x.id);
    if (real.length) {
      await prisma.tradingAccount.updateMany({ where: { id: { in: real } }, data: { liveExecutionEnabled: false } });
      await prisma.autoTradeOrder.updateMany({ where: { accountId: { in: real }, status: 'QUEUED' }, data: { status: 'EXPIRED', note: 'Real-account access was removed by the admin.' } });
    }
  }
  await writeAuditLog({ actorId: a.actor.id, actorEmail: a.actor.email, actorRole: a.actor.role, action: 'AUTO_TRADE_ACCESS_CHANGED', targetType: 'USER', targetId: userId, ipAddress: getClientIp(req),
    metadata: { targetEmail: target.email, previous: toAccess(target.autoTradeAccess), access, maxLot, dailyLossPct } }).catch(() => undefined);
  console.info(`[AutoTrade] access for ${target.email}: ${toAccess(target.autoTradeAccess)} -> ${access}, max lot ${maxLot}, daily loss limit ${dailyLossPct}%`);
  return NextResponse.json(await view());
}
