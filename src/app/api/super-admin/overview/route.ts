import { NextRequest, NextResponse } from 'next/server';
import { ensureDefaultDatabaseRecords, prisma } from '@/lib/db/prisma';
import { defaultProviderManager } from '@/lib/market/providerManager';
import { requirePermission } from '@/lib/security/auth';
import { getAllPublicProviderKeyStatuses } from '@/lib/security/secretVault';

export async function GET(req: NextRequest) {
  const auth = await requirePermission(req, 'VIEW_SYSTEM_MONITORING');
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  await ensureDefaultDatabaseRecords();

  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const [
    totalUsers,
    activeUsers,
    suspendedUsers,
    disabledUsers,
    superAdminCount,
    adminCount,
    standardUserCount,
    activeSessionsCount,
    aiRequestsTotal,
    aiRequests24h,
    aiErrorsTotal,
    providerConfigs,
    systemSetting,
    aiConfig,
    recentAuditLogs,
    providerKeyStatuses,
    runtimeHealth,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { status: 'ACTIVE' } }),
    prisma.user.count({ where: { status: 'SUSPENDED' } }),
    prisma.user.count({ where: { status: 'DISABLED' } }),
    prisma.user.count({ where: { role: 'SUPER_ADMIN' } }),
    prisma.user.count({ where: { role: 'ADMIN' } }),
    prisma.user.count({ where: { role: 'USER' } }),
    prisma.session.count({
      where: {
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
    }),
    prisma.aIUsageRecord.count(),
    prisma.aIUsageRecord.count({ where: { createdAt: { gte: since24h } } }),
    prisma.aIUsageRecord.count({ where: { success: false } }),
    prisma.providerConfiguration.findMany({ orderBy: { priority: 'asc' } }),
    prisma.systemSetting.findUnique({ where: { id: 'default' } }),
    prisma.aIConfiguration.findUnique({ where: { id: 'default' } }),
    auth.actor.user.role === 'SUPER_ADMIN'
      ? prisma.auditLog.findMany({
          orderBy: { createdAt: 'desc' },
          take: 12,
        })
      : Promise.resolve([]),
    auth.actor.user.role === 'SUPER_ADMIN'
      ? getAllPublicProviderKeyStatuses()
      : Promise.resolve([]),
    defaultProviderManager.getHealthStatusesAsync(),
  ]);

  const marketApiErrorsTotal = providerConfigs.reduce((acc, c) => acc + c.errorCountTotal, 0);
  const marketApiRequestsTotal = providerConfigs.reduce((acc, c) => acc + c.requestCountTotal, 0);

  return NextResponse.json(
    {
      metrics: {
        totalUsers,
        activeUsers,
        suspendedUsers,
        disabledUsers,
        superAdminCount,
        adminCount,
        standardUserCount,
        activeSessionsCount,
        aiRequestsTotal,
        aiRequests24h,
        aiErrorsTotal,
        marketApiRequestsTotal,
        marketApiErrorsTotal,
        totalApiErrors: aiErrorsTotal + marketApiErrorsTotal,
      },
      systemHealth: {
        databaseStatus: 'HEALTHY',
        encryptionStatus: 'AES-256-GCM ACTIVE',
        maintenanceMode: systemSetting?.maintenanceMode ?? false,
        strictLiveOnlyMode: systemSetting?.strictLiveOnlyMode ?? false,
        aiEnabled: aiConfig?.aiEnabled ?? true,
        activeAiModel: aiConfig?.modelId ?? 'llama-3.3-70b-versatile',
      },
      runtimeProviderHealth: runtimeHealth,
      providerKeyStatuses:
        auth.actor.user.role === 'SUPER_ADMIN'
          ? providerKeyStatuses.map((p) => ({
              provider: p.provider,
              displayName: p.displayName,
              configured: p.configured,
              source: p.source,
              enabled: p.enabled,
              connectionStatus: p.connectionStatus,
              lastTestedAt: p.lastTestedAt,
              lastSuccessfulAt: p.lastSuccessfulAt,
            }))
          : [],
      recentAuditLogs: recentAuditLogs.map((l) => ({
        ...l,
        actorId: l.actorUserId,
        targetType: l.resource,
        targetId: l.resourceId,
      })),
    },
    { status: 200 }
  );
}
