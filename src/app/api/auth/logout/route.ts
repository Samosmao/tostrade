import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { writeAuditLog } from '@/lib/security/audit';
import { SESSION_COOKIE_NAME, getAuthenticatedDatabaseActor } from '@/lib/security/auth';
import { getClientIp } from '@/lib/security/rateLimit';
import { verifySameOriginCsrf } from '@/lib/security/sanitize';

export async function POST(req: NextRequest) {
  if (!verifySameOriginCsrf(req)) {
    return NextResponse.json({ error: 'CSRF origin check failed.' }, { status: 403 });
  }

  const actor = await getAuthenticatedDatabaseActor(req);
  if (actor) {
    await prisma.session
      .update({
        where: { id: actor.session.id },
        data: {
          revokedAt: new Date(),
        },
      })
      .catch(() => null);

    await writeAuditLog({
      actorId: actor.user.id,
      actorEmail: actor.user.email,
      actorRole: actor.user.role,
      action: 'USER_LOGOUT',
      targetType: 'SESSION',
      targetId: actor.session.id,
      ipAddress: getClientIp(req),
    });
  }

  const response = NextResponse.json({ authenticated: false }, { status: 200 });
  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: '',
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production' || req.nextUrl.protocol === 'https:',
    path: '/',
    maxAge: 0,
  });
  return response;
}
