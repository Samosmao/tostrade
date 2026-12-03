import { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { requirePermission } from '@/lib/security/auth';

export async function GET(req: NextRequest) {
  const auth = await requirePermission(req, 'VIEW_AUDIT_LOGS');
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { searchParams } = new URL(req.url);
  const search = searchParams.get('search')?.trim() ?? '';
  const actionFilter = searchParams.get('action')?.trim() ?? '';
  const limit = Math.min(200, Math.max(10, Number(searchParams.get('limit') ?? '100')));

  const where: Prisma.AuditLogWhereInput = {};

  if (search) {
    where.OR = [
      { action: { contains: search, mode: 'insensitive' } },
      { actorEmail: { contains: search, mode: 'insensitive' } },
      { resource: { contains: search, mode: 'insensitive' } },
      { resourceId: { contains: search, mode: 'insensitive' } },
    ];
  }

  if (actionFilter) {
    where.action = { contains: actionFilter, mode: 'insensitive' };
  }

  const logs = await prisma.auditLog.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: limit,
  });

  return NextResponse.json(
    {
      logs: logs.map((l) => ({
        id: l.id,
        actorId: l.actorUserId,
        actorEmail: l.actorEmail,
        actorRole: l.actorRole,
        action: l.action,
        targetType: l.resource,
        targetId: l.resourceId,
        ipAddress: l.ipAddress,
        metadata: l.metadataJson ? safeParseJson(l.metadataJson) : null,
        createdAt: l.createdAt.toISOString(),
      })),
    },
    { status: 200 }
  );
}

function safeParseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}
