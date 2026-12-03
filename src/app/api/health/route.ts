import { NextResponse } from 'next/server';
import { getPublicEnvDiagnostics } from '@/lib/env';
import { getXauusdMarketStatus } from '@/lib/market/calendar';
import { defaultProviderManager } from '@/lib/market/providerManager';
import { V1_BROKER_INTEGRATIONS } from '@/types/architecture';

export const dynamic = 'force-dynamic';

export async function GET() {
  const envInfo = getPublicEnvDiagnostics();
  const marketStatus = getXauusdMarketStatus();
  const providerHealth = defaultProviderManager.getHealthStatuses();

  return NextResponse.json(
    {
      status: 'ok',
      service: 'Tos Trade — Trading Intelligence Platform',
      version: '1.0.0',
      timestampUtc: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      marketStatus,
      environment: envInfo,
      providers: providerHealth,
      safety: {
        autoTradingEnabled: false,
        brokerExecutionDisabled: true,
        brokers: V1_BROKER_INTEGRATIONS,
      },
    },
    { status: 200 }
  );
}
