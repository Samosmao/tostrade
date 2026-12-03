import { prisma } from '@/lib/db/prisma';

export const EXNESS_API_BROKER = 'EXNESS_API';
const SERVER = 'Exness API';

/**
 * The trading-account record auto trade works with (settings, orders, limits) for an Exness account linked by key.
 * Recorded as a real account: Exness does not tell demo from real, and the safe assumption is real.
 * Returns null when that Exness account already belongs to another member.
 */
export async function attachTradingAccount(userId: string, exnessAccountId: string): Promise<string | null> {
  const where = { broker_accountNumber_serverName: { broker: EXNESS_API_BROKER, accountNumber: exnessAccountId, serverName: SERVER } };
  const existing = await prisma.tradingAccount.findUnique({ where });
  if (existing && existing.userId !== userId) return null;
  const account = existing
    ? await prisma.tradingAccount.update({ where: { id: existing.id }, data: { isActive: true, accountMode: 'LIVE' } })
    : await prisma.tradingAccount.create({ data: { userId, broker: EXNESS_API_BROKER, accountNumber: exnessAccountId, serverName: SERVER, accountMode: 'LIVE', liveExecutionEnabled: false } });
  await prisma.autoTradeSetting.upsert({ where: { accountId: account.id }, update: {}, create: { accountId: account.id } });
  await prisma.exnessTradeLink.updateMany({ where: { userId, exnessAccountId }, data: { tradingAccountId: account.id } });
  return account.id;
}

/** The account the member's Auto trade card manages: the Exness account linked by key. (The MT5 EA path was removed in Nov 2026.) */
export async function activeTradingAccount(userId: string) {
  const link = await prisma.exnessTradeLink.findUnique({ where: { userId }, select: { tradingAccountId: true } });
  if (link?.tradingAccountId) {
    const linked = await prisma.tradingAccount.findUnique({ where: { id: link.tradingAccountId } });
    if (linked && linked.userId === userId) return linked;
  }
  return null;
}
