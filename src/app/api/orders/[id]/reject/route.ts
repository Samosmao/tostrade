import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { parseSafeJsonBody, verifySameOriginCsrf } from '@/lib/security/sanitize';

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!verifySameOriginCsrf(req)) {
    return NextResponse.json({ error: 'CSRF origin verification failed.' }, { status: 403 });
  }
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });

  const { id } = await context.params;
  const body = await parseSafeJsonBody<{ reason?: string }>(req, 4096);
  const reason = body.ok && body.data?.reason ? String(body.data.reason).slice(0, 300) : 'Rejected by user';

  const order = await prisma.order.findFirst({ where: { id, userId: actor.user.id } });
  if (!order) return NextResponse.json({ error: 'Order not found.' }, { status: 404 });

  const updated = await prisma.order.update({
    where: { id: order.id },
    data: {
      approvalStatus: 'REJECTED',
      executionStatus: 'CANCELLED',
      rejectionReason: reason,
    },
  });

  await prisma.executionEvent.create({
    data: {
      accountId: order.accountId,
      orderId: order.id,
      eventType: 'ORDER_MANUALLY_REJECTED',
      payloadJson: JSON.stringify({ reason }),
    },
  });

  return NextResponse.json({ ok: true, order: updated });
}
