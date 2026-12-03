import { NextRequest, NextResponse } from 'next/server';
import { triggerEmergencyKillSwitch } from '@/lib/execution/orderOrchestrator';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { verifySameOriginCsrf } from '@/lib/security/sanitize';

export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) {
    return NextResponse.json({ error: 'CSRF origin verification failed.' }, { status: 403 });
  }
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });

  const summary = await triggerEmergencyKillSwitch(actor.user.id, 'Emergency Stop triggered from terminal');
  return NextResponse.json({ ok: true, ...summary });
}
