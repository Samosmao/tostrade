import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { ensureDefaultDatabaseRecords, prisma } from '@/lib/db/prisma';
import { writeAuditLog } from '@/lib/security/audit';
import { requirePermission } from '@/lib/security/auth';
import { getClientIp } from '@/lib/security/rateLimit';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';
import { invalidateProviderAndVaultCaches } from '@/lib/security/secretVault';

const UpdateSystemSettingsSchema = z.object({
  maintenanceMode: z.boolean().optional(),
  allowNewRegistrations: z.boolean().optional(),
  defaultChartTimeframe: z.enum(['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1']).optional(),
  defaultTheme: z.enum(['light', 'dark']).optional(),
  defaultLanguage: z.enum(['EN', 'KM', 'BILINGUAL']).optional(),
  refreshIntervalSeconds: z.number().int().min(5).max(300).optional(),
  signalAlertPopupEnabled: z.boolean().optional(),
  strictLiveOnlyMode: z.boolean().optional(),
  demoFallbackAllowed: z.boolean().optional(),
  autoFallbackEnabled: z.boolean().optional(),
});

function formatSystemSettingResponse(row: {
  maintenanceMode: boolean;
  registrationEnabled: boolean;
  defaultTimeframe: string;
  defaultTheme: string;
  defaultLanguage: string;
  strictLiveOnlyMode: boolean;
  autoFallbackEnabled: boolean;
} | null) {
  return {
    maintenanceMode: row?.maintenanceMode ?? false,
    allowNewRegistrations: row?.registrationEnabled ?? false,
    defaultChartTimeframe: (row?.defaultTimeframe ?? 'M15') as
      | 'M1'
      | 'M5'
      | 'M15'
      | 'M30'
      | 'H1'
      | 'H4'
      | 'D1'
      | 'W1',
    defaultTheme: (row?.defaultTheme ?? 'light') as 'light' | 'dark',
    defaultLanguage: (row?.defaultLanguage?.toUpperCase() ?? 'EN') as 'EN' | 'KM' | 'BILINGUAL',
    refreshIntervalSeconds: 30,
    signalAlertPopupEnabled: true,
    strictLiveOnlyMode: row?.strictLiveOnlyMode ?? false,
    demoFallbackAllowed: !(row?.strictLiveOnlyMode ?? false),
    autoFallbackEnabled: row?.autoFallbackEnabled ?? true,
  };
}

export async function GET(req: NextRequest) {
  const auth = await requirePermission(req, 'MANAGE_SYSTEM_SETTINGS');
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  await ensureDefaultDatabaseRecords();
  const row = await prisma.systemSetting.findUnique({ where: { id: 'default' } });

  return NextResponse.json({ systemSetting: formatSystemSettingResponse(row) }, { status: 200 });
}

export async function PUT(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) {
    return NextResponse.json({ error: 'CSRF origin check failed.' }, { status: 403 });
  }

  const auth = await requirePermission(req, 'MANAGE_SYSTEM_SETTINGS');
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const bodyResult = await parseSafeJsonBody(req, 16384);
  if (!bodyResult.ok) {
    return NextResponse.json({ error: bodyResult.error }, { status: bodyResult.status });
  }

  const parsed = UpdateSystemSettingsSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid system settings payload.', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const payload = parsed.data;
  const actor = auth.actor.user;
  const ip = getClientIp(req);

  await ensureDefaultDatabaseRecords();

  const updated = await prisma.systemSetting.update({
    where: { id: 'default' },
    data: {
      ...(payload.maintenanceMode !== undefined
        ? { maintenanceMode: payload.maintenanceMode }
        : {}),
      ...(payload.allowNewRegistrations !== undefined
        ? { registrationEnabled: payload.allowNewRegistrations }
        : {}),
      ...(payload.defaultChartTimeframe !== undefined
        ? { defaultTimeframe: payload.defaultChartTimeframe }
        : {}),
      ...(payload.defaultTheme !== undefined ? { defaultTheme: payload.defaultTheme } : {}),
      ...(payload.defaultLanguage !== undefined
        ? { defaultLanguage: payload.defaultLanguage.toLowerCase() }
        : {}),
      ...(payload.strictLiveOnlyMode !== undefined
        ? { strictLiveOnlyMode: payload.strictLiveOnlyMode }
        : {}),
      ...(payload.autoFallbackEnabled !== undefined
        ? { autoFallbackEnabled: payload.autoFallbackEnabled }
        : {}),
    },
  });

  await invalidateProviderAndVaultCaches();

  await writeAuditLog({
    actorId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'SYSTEM_SETTINGS_UPDATED',
    targetType: 'SYSTEM_SETTING',
    targetId: 'default',
    ipAddress: ip,
    metadata: payload,
  });

  return NextResponse.json(
    {
      systemSetting: formatSystemSettingResponse(updated),
      message: 'System configuration saved to PostgreSQL.',
    },
    { status: 200 }
  );
}
