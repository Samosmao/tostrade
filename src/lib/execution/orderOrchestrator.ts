import { prisma } from '@/lib/db/prisma';
import { evaluateOrderRisk } from '@/lib/risk/riskEngine';

export interface SubmitOrderInput {
  idempotencyKey: string;
  userId: string;
  accountId: string;
  botId?: string;
  signalId?: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  orderType?: 'MARKET' | 'LIMIT' | 'STOP';
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  spreadPoints: number;
  expectedSlippagePoints?: number;
  mode: 'MANUAL' | 'AUTO';
  riskProfileId?: string;
  expiresInSeconds?: number;
}

export async function submitOrderCandidate(input: SubmitOrderInput) {
  const existing = await prisma.order.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
  });
  if (existing) {
    return { deduplicated: true, order: existing, riskResult: null };
  }

  const account = await prisma.tradingAccount.findUnique({
    where: { id: input.accountId },
  });
  if (!account || account.userId !== input.userId) {
    throw new Error('Trading account not found or unauthorized.');
  }

  let bot = null;
  if (input.botId) {
    bot = await prisma.tradingBot.findUnique({
      where: { id: input.botId },
      include: { riskProfile: true },
    });
    if (!bot || bot.userId !== input.userId) {
      throw new Error('Trading bot not found or unauthorized.');
    }
  }

  const riskProfile =
    bot?.riskProfile ??
    (input.riskProfileId
      ? await prisma.riskProfile.findFirst({
          where: { id: input.riskProfileId, userId: input.userId },
        })
      : await prisma.riskProfile.findFirst({
          where: { userId: input.userId },
          orderBy: { createdAt: 'asc' },
        }));

  if (!riskProfile) {
    throw new Error('No RiskProfile configured for this user.');
  }

  const openPositionsCount = await prisma.position.count({
    where: { accountId: account.id, status: 'OPEN' },
  });

  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const closedToday = await prisma.position.findMany({
    where: {
      accountId: account.id,
      status: 'CLOSED',
      closedAt: { gte: startOfDay },
    },
    select: { realizedPnl: true },
  });
  const dailyPnlUsd = closedToday.reduce((sum, p) => sum + (p.realizedPnl ?? 0), 0);

  const riskResult = evaluateOrderRisk({
    symbol: input.symbol,
    side: input.side,
    entryPrice: input.entryPrice,
    stopLoss: input.stopLoss,
    takeProfit: input.takeProfit,
    spreadPoints: input.spreadPoints,
    expectedSlippagePoints: input.expectedSlippagePoints,
    openPositionsCount,
    botStatus: bot?.status,
    account: {
      accountMode: account.accountMode,
      liveExecutionEnabled: account.liveExecutionEnabled,
      balance: account.balance,
      equity: account.equity,
      peakEquity: Math.max(account.balance, account.equity),
      dailyPnlUsd,
      freeMargin: account.freeMargin,
      leverage: account.leverage,
      contractSize: account.contractSize,
      volumeMin: account.volumeMin,
      volumeMax: account.volumeMax,
      volumeStep: account.volumeStep,
    },
    riskProfile,
  });

  if (!riskResult.approved) {
    const rejectedOrder = await prisma.order.create({
      data: {
        idempotencyKey: input.idempotencyKey,
        userId: input.userId,
        accountId: account.id,
        botId: bot?.id ?? null,
        signalId: input.signalId ?? null,
        symbol: 'XAUUSD',
        side: input.side,
        orderType: input.orderType ?? 'MARKET',
        requestedLots: 0,
        entryPrice: input.entryPrice,
        stopLoss: input.stopLoss,
        takeProfit: input.takeProfit,
        approvalStatus: 'REJECTED',
        executionStatus: 'FAILED',
        rejectionReason: riskResult.rejectionReasons.join(' | '),
      },
    });
    await prisma.executionEvent.create({
      data: {
        accountId: account.id,
        orderId: rejectedOrder.id,
        eventType: 'RISK_REJECTED',
        payloadJson: JSON.stringify({ reasons: riskResult.rejectionReasons }),
      },
    });
    return { deduplicated: false, order: rejectedOrder, riskResult };
  }

  let approvalStatus: 'PENDING_APPROVAL' | 'AUTO_APPROVED' = 'PENDING_APPROVAL';
  if (input.mode === 'AUTO') {
    if (!bot || !bot.autoExecutionConsent || bot.status !== 'RUNNING') {
      throw new Error(
        'AUTO execution requires a RUNNING bot with explicit user autoExecutionConsent.'
      );
    }
    approvalStatus = 'AUTO_APPROVED';
  }

  const expiresAt = input.expiresInSeconds
    ? new Date(Date.now() + input.expiresInSeconds * 1000)
    : new Date(Date.now() + 5 * 60 * 1000);

  const order = await prisma.order.create({
    data: {
      idempotencyKey: input.idempotencyKey,
      userId: input.userId,
      accountId: account.id,
      botId: bot?.id ?? null,
      signalId: input.signalId ?? null,
      symbol: 'XAUUSD',
      side: input.side,
      orderType: input.orderType ?? 'MARKET',
      requestedLots: riskResult.lots,
      entryPrice: input.entryPrice,
      stopLoss: input.stopLoss,
      takeProfit: input.takeProfit,
      approvalStatus,
      executionStatus: 'QUEUED',
      expiresAt,
    },
  });

  await prisma.executionEvent.create({
    data: {
      accountId: account.id,
      orderId: order.id,
      eventType: approvalStatus === 'AUTO_APPROVED' ? 'ORDER_AUTO_QUEUED' : 'ORDER_PENDING_APPROVAL',
      payloadJson: JSON.stringify({
        lots: riskResult.lots,
        riskAmountUsd: riskResult.riskAmountUsd,
        riskReward: riskResult.riskReward,
      }),
    },
  });

  return { deduplicated: false, order, riskResult };
}

export async function triggerEmergencyKillSwitch(userId: string, reason = 'User emergency stop') {
  const [riskProfiles, bots, cancelledOrders] = await prisma.$transaction([
    prisma.riskProfile.updateMany({
      where: { userId },
      data: { killSwitchActive: true },
    }),
    prisma.tradingBot.updateMany({
      where: { userId },
      data: { status: 'KILLED', executionMode: 'MANUAL' },
    }),
    prisma.order.updateMany({
      where: {
        userId,
        executionStatus: { in: ['QUEUED', 'SENT_TO_BRIDGE'] },
      },
      data: {
        approvalStatus: 'REJECTED',
        executionStatus: 'CANCELLED',
        rejectionReason: reason,
      },
    }),
  ]);

  const accounts = await prisma.tradingAccount.findMany({
    where: { userId },
    select: { id: true },
  });

  for (const acc of accounts) {
    await prisma.executionEvent.create({
      data: {
        accountId: acc.id,
        eventType: 'EMERGENCY_KILL_SWITCH',
        payloadJson: JSON.stringify({
          reason,
          riskProfilesUpdated: riskProfiles.count,
          botsKilled: bots.count,
          ordersCancelled: cancelledOrders.count,
        }),
      },
    });
  }

  return {
    riskProfilesUpdated: riskProfiles.count,
    botsKilled: bots.count,
    ordersCancelled: cancelledOrders.count,
  };
}
