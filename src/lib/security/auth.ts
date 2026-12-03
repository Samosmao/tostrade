import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { User, UserRole } from '@prisma/client';
import {
  ensureDefaultDatabaseRecords,
  prisma,
  SafeSerializedUser,
  toSafeUser,
} from '@/lib/db/prisma';
import { getServerEnv } from '../env';
import { PermissionKey, roleHasPermission } from './rbac';

export const SESSION_COOKIE_NAME = 'gv_session_token';
export const SESSION_DURATION_SECONDS = 60 * 60 * 24; // 24 hours
/** With "Remember me" ticked at sign-in. The session can still be revoked from Security at any time. */
export const REMEMBER_DURATION_SECONDS = 60 * 60 * 24 * 30; // 30 days

export interface SessionPayload {
  sub: string;
  username: string;
  userId?: string;
  sessionId?: string;
  email?: string;
  fullName?: string;
  role: UserRole;
  mfaVerified?: boolean;
  iat: number;
  exp: number;
}

export interface AuthenticatedActor {
  user: User;
  safeUser: SafeSerializedUser;
  sessionId: string;
  session: {
    id: string;
    expiresAt: Date;
  };
  mfaVerified: boolean;
  lastAuthenticatedAt: Date;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(base64Url: string): Uint8Array {
  const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
  const pad = base64.length % 4 === 0 ? '' : '='.repeat(4 - (base64.length % 4));
  const binary = atob(base64 + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function hmacSign(message: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await globalThis.crypto.subtle.sign('HMAC', key, enc.encode(message));
  return toBase64Url(new Uint8Array(signature));
}

export function hashSessionToken(rawToken: string): string {
  return createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

/**
 * Creates the signed token for a database-backed session.
 */
export async function createSessionToken(
  usernameOrEmail: string,
  extra: {
    userId: string;
    sessionId: string;
    role: UserRole;
    fullName?: string;
    mfaVerified?: boolean;
    durationSeconds?: number;
  }
): Promise<string> {
  const env = getServerEnv();
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    sub: usernameOrEmail,
    username: usernameOrEmail,
    userId: extra.userId,
    sessionId: extra.sessionId,
    email: usernameOrEmail,
    fullName: extra.fullName,
    role: extra.role,
    mfaVerified: extra.mfaVerified ?? false,
    iat: nowSec,
    exp: nowSec + (extra.durationSeconds ?? SESSION_DURATION_SECONDS),
  };
  const encodedPayload = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const signature = await hmacSign(encodedPayload, env.AUTH_SECRET);
  return `${encodedPayload}.${signature}`;
}

/**
 * Creates a persistent PostgreSQL `Session` row and returns the signed raw token.
 */
export async function createDatabaseSession(params: {
  user?: User;
  userId?: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  mfaVerified?: boolean;
  remember?: boolean;
}): Promise<{ token: string; rawToken: string; sessionId: string; expiresAt: Date; maxAgeSeconds: number }> {
  const resolvedUser =
    params.user ??
    (params.userId
      ? await prisma.user.findUniqueOrThrow({ where: { id: params.userId } })
      : null);

  if (!resolvedUser) {
    throw new Error('Either user or userId is required to create a database session.');
  }

  const maxAgeSeconds = params.remember ? REMEMBER_DURATION_SECONDS : SESSION_DURATION_SECONDS;
  const expiresAt = new Date(Date.now() + maxAgeSeconds * 1000);
  const tempId = randomBytes(12).toString('hex');

  const rawToken = await createSessionToken(resolvedUser.email, {
    userId: resolvedUser.id,
    sessionId: tempId,
    role: resolvedUser.role,
    fullName: resolvedUser.fullName,
    mfaVerified: params.mfaVerified ?? false,
    durationSeconds: maxAgeSeconds,
  });

  const tokenHash = hashSessionToken(rawToken);
  const session = await prisma.session.create({
    data: {
      tokenHash,
      userId: resolvedUser.id,
      ipAddress: params.ipAddress ?? null,
      userAgent: params.userAgent ?? null,
      mfaVerified: params.mfaVerified ?? false,
      lastAuthenticatedAt: new Date(),
      expiresAt,
    },
  });

  return {
    token: rawToken,
    rawToken,
    sessionId: session.id,
    expiresAt,
    maxAgeSeconds,
  };
}

export async function verifySessionToken(
  token: string | undefined | null
): Promise<SessionPayload | null> {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, signature] = parts;
  if (!encodedPayload || !signature) return null;

  try {
    const env = getServerEnv();
    const expectedSig = await hmacSign(encodedPayload, env.AUTH_SECRET);
    if (signature.length !== expectedSig.length) return null;

    let mismatch = 0;
    for (let i = 0; i < signature.length; i++) {
      mismatch |= signature.charCodeAt(i) ^ expectedSig.charCodeAt(i);
    }
    if (mismatch !== 0) return null;

    const decoded = new TextDecoder().decode(fromBase64Url(encodedPayload));
    const payload = JSON.parse(decoded) as SessionPayload;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp < nowSec) return null;

    const validRoles = ['SUPER_ADMIN', 'ADMIN', 'USER'];
    if (!payload.userId || !validRoles.includes(payload.role)) return null;
    if (!payload.username) payload.username = payload.sub;
    return payload;
  } catch {
    return null;
  }
}

export function extractRawTokenFromRequest(req: NextRequest): string | null {
  const cookieToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (cookieToken) return cookieToken;
  const authHeader = req.headers.get('authorization');
  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return null;
}

/**
 * Resolves the full database-backed `AuthenticatedActor` from a request.
 * Strictly requires an active PostgreSQL `Session` and an `ACTIVE` `User`.
 */
export async function getAuthenticatedDatabaseActor(
  req: NextRequest
): Promise<AuthenticatedActor | null> {
  await ensureDefaultDatabaseRecords();
  const rawToken = extractRawTokenFromRequest(req);
  if (!rawToken) return null;

  const payload = await verifySessionToken(rawToken);
  if (!payload || !payload.userId) return null;

  try {
    const tokenHash = hashSessionToken(rawToken);
    const dbSession = await prisma.session.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!dbSession || dbSession.revokedAt !== null) return null;
    if (dbSession.expiresAt.getTime() < Date.now()) return null;
    if (dbSession.user.status !== 'ACTIVE') return null;

    void prisma.user
      .update({
        where: { id: dbSession.user.id },
        data: { lastActivityAt: new Date() },
      })
      .catch(() => {});

    return {
      user: dbSession.user,
      safeUser: toSafeUser(dbSession.user),
      sessionId: dbSession.id,
      session: {
        id: dbSession.id,
        expiresAt: dbSession.expiresAt,
      },
      mfaVerified: dbSession.mfaVerified,
      lastAuthenticatedAt: dbSession.lastAuthenticatedAt,
    };
  } catch {
    return null;
  }
}

/**
 * Enforces RBAC role and permission requirements on server API routes.
 */
export async function requirePermission(
  req: NextRequest,
  requiredPermission: PermissionKey
): Promise<
  | { authorized: true; ok: true; actor: AuthenticatedActor }
  | { authorized: false; ok: false; status: number; error: string; response: NextResponse }
> {
  const actor = await getAuthenticatedDatabaseActor(req);
  if (!actor) {
    const errorMsg = 'Active authenticated database session required.';
    return {
      authorized: false,
      ok: false,
      status: 401,
      error: errorMsg,
      response: NextResponse.json(
        {
          error: 'UNAUTHORIZED',
          message: errorMsg,
        },
        { status: 401 }
      ),
    };
  }

  if (!roleHasPermission(actor.user.role, requiredPermission)) {
    const errorMsg = `Insufficient role permissions. Required permission: ${requiredPermission} (Current role: ${actor.user.role}).`;
    return {
      authorized: false,
      ok: false,
      status: 403,
      error: errorMsg,
      response: NextResponse.json(
        {
          error: 'FORBIDDEN',
          message: errorMsg,
        },
        { status: 403 }
      ),
    };
  }

  return { authorized: true, ok: true, actor };
}

/**
 * Constant-time verification of the one-time `SUPER_ADMIN_BOOTSTRAP_SECRET`.
 */
export function verifyBootstrapSecret(candidateSecret: string): boolean {
  const configured = getServerEnv().SUPER_ADMIN_BOOTSTRAP_SECRET;
  if (!configured || !candidateSecret) return false;
  const a = Buffer.from(configured.trim(), 'utf8');
  const b = Buffer.from(candidateSecret.trim(), 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
