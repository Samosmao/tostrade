import { randomBytes } from 'node:crypto';
import { assertQaDatabase, qaAdmin } from '../../scripts/qa-env.mjs';
import { NextRequest } from 'next/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { ensureDefaultDatabaseRecords, prisma } from '@/lib/db/prisma';
import { decryptSecret, encryptSecret, formatMaskedKeyPreview } from '@/lib/security/encryption';
import { hashPassword, validatePasswordStrength, verifyPassword } from '@/lib/security/password';
import {
  generateRecoveryCodes,
  generateTotpCode,
  generateTotpEnrollment,
  verifyAndConsumeRecoveryCode,
  verifyTotpCode,
} from '@/lib/security/totp';
import {
  SESSION_COOKIE_NAME,
  createDatabaseSession,
  getAuthenticatedDatabaseActor,
  requirePermission,
} from '@/lib/security/auth';
import {
  getAllPublicProviderKeyStatuses,
  resolveProviderCredential,
  rotateAllStoredSecrets,
  upsertEncryptedProviderSecret,
} from '@/lib/security/secretVault';
import { writeAuditLog } from '@/lib/security/audit';
import { GET as getOverview } from '@/app/api/super-admin/overview/route';
import { GET as getUsers, POST as createUser } from '@/app/api/super-admin/users/route';
import { PATCH as patchUser, DELETE as deleteUser } from '@/app/api/super-admin/users/[id]/route';
import {
  GET as getApiKeys,
  POST as saveApiKey,
  DELETE as deleteApiKey,
} from '@/app/api/super-admin/api-keys/route';
import { GET as getAuditLogs } from '@/app/api/super-admin/audit-logs/route';
import { GET as getBootstrapStatus, POST as postBootstrap } from '@/app/api/auth/bootstrap/route';
import { POST as postLogin } from '@/app/api/auth/login/route';
import { PUT as putSystemSettings } from '@/app/api/super-admin/system/route';
import { defaultProviderManager } from '@/lib/market/providerManager';
import { computeAllIndicators } from '@/lib/indicators/engine';
import { evaluateTechnicalSignal } from '@/lib/signals/generator';
import { getStrategyById } from '@/lib/strategies/presets';
import { TIMEFRAMES } from '@/types/market';

const makePassword = () => `Qa!${randomBytes(24).toString('hex')}`;
const makeProviderKey = () => `gsk_${randomBytes(20).toString('hex')}`;
const qaPassword = process.env.GOLDVISION_QA_PASSWORD ?? makePassword();
const vaultFixture = makeProviderKey();

function makeAuthRequest(
  url: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
  } = {}
): NextRequest {
  const { method = 'GET', token, body } = options;
  const headers = new Headers({
    origin: 'http://localhost:3000',
    host: 'localhost:3000',
  });
  if (token) {
    headers.set('cookie', `${SESSION_COOKIE_NAME}=${token}`);
  }
  if (body !== undefined) {
    headers.set('content-type', 'application/json');
  }
  return new NextRequest(url, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe('GoldVision AI — Phase 4 Super Admin, RBAC, Vault Encryption & Audit Suite', () => {
  let superAdminId = '';
  let superAdminToken = '';
  let adminId = '';
  let adminToken = '';
  let standardUserId = '';
  let standardUserToken = '';

  beforeAll(async () => {
    assertQaDatabase();
    await ensureDefaultDatabaseRecords();

    // Clean up any previous test fixtures
    await prisma.session.deleteMany();
    await prisma.passwordResetToken.deleteMany();
    await prisma.loginHistory.deleteMany();
    await prisma.providerSecret.deleteMany();
    await prisma.user.deleteMany();

    // 1. Seed primary SUPER_ADMIN
    const superAdmin = await prisma.user.create({
      data: {
        fullName: 'Primary Super Admin',
        email: qaAdmin,
        passwordHash: hashPassword(qaPassword),
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
      },
    });
    superAdminId = superAdmin.id;
    superAdminToken = (await createDatabaseSession({ userId: superAdmin.id })).rawToken;

    // 2. Seed ordinary ADMIN
    const admin = await prisma.user.create({
      data: {
        fullName: 'Desk Operations Admin',
        email: 'ops.admin@goldvision.local',
        passwordHash: hashPassword(makePassword()),
        role: 'ADMIN',
        status: 'ACTIVE',
      },
    });
    adminId = admin.id;
    adminToken = (await createDatabaseSession({ userId: admin.id })).rawToken;

    // 3. Seed standard USER
    const stdUser = await prisma.user.create({
      data: {
        fullName: 'Institutional Trader',
        email: 'trader@goldvision.local',
        passwordHash: hashPassword(makePassword()),
        role: 'USER',
        status: 'ACTIVE',
      },
    });
    standardUserId = stdUser.id;
    standardUserToken = (await createDatabaseSession({ userId: stdUser.id })).rawToken;
  });

  it('1. Hashes passwords with RFC 9106 Argon2id and enforces password strength', () => {
    const weak = validatePasswordStrength('short1A');
    expect(weak.valid).toBe(false);

    const strong = validatePasswordStrength(qaPassword);
    expect(strong.valid).toBe(true);

    const hash = hashPassword(qaPassword);
    expect(hash.startsWith('$argon2id$v=19$')).toBe(true);
    expect(hash).not.toContain(qaPassword);
    expect(verifyPassword(qaPassword, hash)).toBe(true);
    expect(verifyPassword(makePassword(), hash)).toBe(false);
  });

  it('2. Blocks unauthorized and non-SUPER_ADMIN access to Super Admin endpoints', async () => {
    // Unauthenticated request -> 401
    const unauthReq = makeAuthRequest('http://localhost:3000/api/super-admin/api-keys');
    const unauthRes = await getApiKeys(unauthReq);
    expect(unauthRes.status).toBe(401);

    // Standard USER request -> 403
    const userReq = makeAuthRequest('http://localhost:3000/api/super-admin/api-keys', {
      token: standardUserToken,
    });
    const userRes = await getApiKeys(userReq);
    expect(userRes.status).toBe(403);

    // Ordinary ADMIN request to API Keys -> 403 (ADMIN cannot view or modify API keys)
    const adminKeyReq = makeAuthRequest('http://localhost:3000/api/super-admin/api-keys', {
      token: adminToken,
    });
    const adminKeyRes = await getApiKeys(adminKeyReq);
    expect(adminKeyRes.status).toBe(403);

    // Ordinary ADMIN request to Audit Logs -> 403
    const adminAuditReq = makeAuthRequest('http://localhost:3000/api/super-admin/audit-logs', {
      token: adminToken,
    });
    const adminAuditRes = await getAuditLogs(adminAuditReq);
    expect(adminAuditRes.status).toBe(403);

    // Check VIEW_SUPER_ADMIN_DASHBOARD permission directly
    const userDashPerm = await requirePermission(userReq, 'VIEW_SUPER_ADMIN_DASHBOARD');
    expect(userDashPerm.ok).toBe(false);
  });

  it('3. Prevents privilege escalation: ADMIN cannot create or modify SUPER_ADMIN or ADMIN accounts', async () => {
    // ADMIN attempts to create a SUPER_ADMIN account -> 403
    const escalateCreateReq = makeAuthRequest('http://localhost:3000/api/super-admin/users', {
      method: 'POST',
      token: adminToken,
      body: {
        fullName: 'Rogue Super Admin',
        email: 'rogue@goldvision.local',
        password: makePassword(),
        role: 'SUPER_ADMIN',
      },
    });
    const escalateCreateRes = await createUser(escalateCreateReq);
    expect(escalateCreateRes.status).toBe(403);

    // ADMIN attempts to modify existing SUPER_ADMIN account -> 403
    const escalatePatchReq = makeAuthRequest(
      `http://localhost:3000/api/super-admin/users/${superAdminId}`,
      {
        method: 'PATCH',
        token: adminToken,
        body: {
          action: 'CHANGE_STATUS',
          status: 'SUSPENDED',
        },
      }
    );
    const escalatePatchRes = await patchUser(escalatePatchReq, {
      params: Promise.resolve({ id: superAdminId }),
    });
    expect(escalatePatchRes.status).toBe(403);

    // ADMIN attempts to promote standard USER to SUPER_ADMIN -> 403
    const promoteReq = makeAuthRequest(
      `http://localhost:3000/api/super-admin/users/${standardUserId}`,
      {
        method: 'PATCH',
        token: adminToken,
        body: {
          action: 'CHANGE_ROLE',
          role: 'SUPER_ADMIN',
        },
      }
    );
    const promoteRes = await patchUser(promoteReq, {
      params: Promise.resolve({ id: standardUserId }),
    });
    expect(promoteRes.status).toBe(403);
  });

  it('4. Encrypts API keys at rest with AES-256-GCM and never returns raw keys in GET responses', async () => {
    const rawGroqSecret = vaultFixture;
    const rawTwelveDataSecret = 'td_live_SuperSecretTwelveDataKey5432';

    // Save Groq key via POST /api/super-admin/api-keys
    const saveGroqReq = makeAuthRequest('http://localhost:3000/api/super-admin/api-keys', {
      method: 'POST',
      token: superAdminToken,
      body: {
        provider: 'GROQ',
        apiKey: rawGroqSecret,
        enabled: true,
      },
    });
    const saveGroqRes = await saveApiKey(saveGroqReq);
    expect(saveGroqRes.status).toBe(200);
    const saveGroqJson = await saveGroqRes.json();
    expect(JSON.stringify(saveGroqJson)).not.toContain(rawGroqSecret);
    expect(saveGroqJson.saved.maskedPreview).toBe(formatMaskedKeyPreview(vaultFixture.slice(-4)));

    // Save Twelve Data key via POST /api/super-admin/api-keys
    const saveTdReq = makeAuthRequest('http://localhost:3000/api/super-admin/api-keys', {
      method: 'POST',
      token: superAdminToken,
      body: {
        provider: 'TWELVE_DATA',
        apiKey: rawTwelveDataSecret,
        enabled: true,
      },
    });
    const saveTdRes = await saveApiKey(saveTdReq);
    expect(saveTdRes.status).toBe(200);

    // Inspect raw database row in PostgreSQL: must be AES-256-GCM ciphertext, not plaintext
    const dbRow = await prisma.providerSecret.findUnique({ where: { provider: 'GROQ' } });
    expect(dbRow).not.toBeNull();
    expect(dbRow!.encryptedValue).not.toContain(rawGroqSecret);
    expect(dbRow!.encryptedValue.startsWith('v1:')).toBe(true);
    expect(decryptSecret(dbRow!.encryptedValue)).toBe(rawGroqSecret);

    // Verify GET /api/super-admin/api-keys returns masked previews only
    const getKeysReq = makeAuthRequest('http://localhost:3000/api/super-admin/api-keys', {
      token: superAdminToken,
    });
    const getKeysRes = await getApiKeys(getKeysReq);
    expect(getKeysRes.status).toBe(200);
    const getKeysText = await getKeysRes.text();
    expect(getKeysText).not.toContain(rawGroqSecret);
    expect(getKeysText).not.toContain(rawTwelveDataSecret);
    expect(getKeysText).toContain(formatMaskedKeyPreview(vaultFixture.slice(-4)));
    expect(getKeysText).toContain('••••••••5432');

    // Verify runtime resolution picks DATABASE_VAULT for both GROQ and TWELVE_DATA
    const resolvedGroq = await resolveProviderCredential('GROQ');
    expect(resolvedGroq.source).toBe('DATABASE_VAULT');
    expect(resolvedGroq.apiKey).toBe(rawGroqSecret);

    const resolvedTd = await resolveProviderCredential('TWELVE_DATA');
    expect(resolvedTd.source).toBe('DATABASE_VAULT');
    expect(resolvedTd.apiKey).toBe(rawTwelveDataSecret);
  });

  it('5. Supports master secret rotation (re-encrypts all stored secrets with new IVs and increments version)', async () => {
    const beforeRotation = await prisma.providerSecret.findUnique({
      where: { provider: 'GROQ' },
    });
    expect(beforeRotation).not.toBeNull();

    const rotationResult = await rotateAllStoredSecrets();
    expect(rotationResult.rotatedCount).toBeGreaterThanOrEqual(2);

    const afterRotation = await prisma.providerSecret.findUnique({
      where: { provider: 'GROQ' },
    });
    expect(afterRotation!.encryptionVersion).toBe(beforeRotation!.encryptionVersion + 1);
    expect(afterRotation!.encryptedValue).not.toBe(beforeRotation!.encryptedValue);
    expect(decryptSecret(afterRotation!.encryptedValue)).toBe(
      vaultFixture
    );

    // Clean up test keys so default demo/fallback state is clean
    const delGroqReq = makeAuthRequest('http://localhost:3000/api/super-admin/api-keys', {
      method: 'DELETE',
      token: superAdminToken,
      body: { provider: 'GROQ' },
    });
    await deleteApiKey(delGroqReq);

    const delTdReq = makeAuthRequest('http://localhost:3000/api/super-admin/api-keys', {
      method: 'DELETE',
      token: superAdminToken,
      body: { provider: 'TWELVE_DATA' },
    });
    await deleteApiKey(delTdReq);
  });

  it('6. Protects the final active SUPER_ADMIN from demotion, suspension, deactivation, or deletion', async () => {
    // Attempt to suspend the only active SUPER_ADMIN -> 400 Safety Lock
    const suspendSelfReq = makeAuthRequest(
      `http://localhost:3000/api/super-admin/users/${superAdminId}`,
      {
        method: 'PATCH',
        token: superAdminToken,
        body: {
          action: 'CHANGE_STATUS',
          status: 'SUSPENDED',
        },
      }
    );
    const suspendSelfRes = await patchUser(suspendSelfReq, {
      params: Promise.resolve({ id: superAdminId }),
    });
    expect(suspendSelfRes.status).toBe(400);
    const suspendSelfJson = await suspendSelfRes.json();
    expect(suspendSelfJson.error).toContain('final active SUPER_ADMIN');

    // Attempt to demote the only active SUPER_ADMIN -> 400 Safety Lock
    const demoteSelfReq = makeAuthRequest(
      `http://localhost:3000/api/super-admin/users/${superAdminId}`,
      {
        method: 'PATCH',
        token: superAdminToken,
        body: {
          action: 'CHANGE_ROLE',
          role: 'USER',
        },
      }
    );
    const demoteSelfRes = await patchUser(demoteSelfReq, {
      params: Promise.resolve({ id: superAdminId }),
    });
    expect(demoteSelfRes.status).toBe(400);

    // Attempt to delete the only active SUPER_ADMIN -> 400 Safety Lock
    const deleteSelfReq = makeAuthRequest(
      `http://localhost:3000/api/super-admin/users/${superAdminId}`,
      {
        method: 'DELETE',
        token: superAdminToken,
      }
    );
    const deleteSelfRes = await deleteUser(deleteSelfReq, {
      params: Promise.resolve({ id: superAdminId }),
    });
    expect(deleteSelfRes.status).toBe(400);
  });

  it('7. Immediately invalidates active sessions when a user is suspended or sessions are revoked', async () => {
    // Verify standardUserToken currently works
    const activeCheckReq = makeAuthRequest('http://localhost:3000/api/auth/session', {
      token: standardUserToken,
    });
    const actorBefore = await getAuthenticatedDatabaseActor(activeCheckReq);
    expect(actorBefore).not.toBeNull();
    expect(actorBefore?.user.id).toBe(standardUserId);

    // SUPER_ADMIN suspends standardUser
    const suspendUserReq = makeAuthRequest(
      `http://localhost:3000/api/super-admin/users/${standardUserId}`,
      {
        method: 'PATCH',
        token: superAdminToken,
        body: {
          action: 'CHANGE_STATUS',
          status: 'SUSPENDED',
        },
      }
    );
    const suspendRes = await patchUser(suspendUserReq, {
      params: Promise.resolve({ id: standardUserId }),
    });
    expect(suspendRes.status).toBe(200);

    // Verify suspended user's existing session token is immediately rejected
    const actorAfterSuspend = await getAuthenticatedDatabaseActor(activeCheckReq);
    expect(actorAfterSuspend).toBeNull();

    // Reactivate standardUser and create a new session, then test explicit REVOKE_SESSIONS
    await patchUser(
      makeAuthRequest(`http://localhost:3000/api/super-admin/users/${standardUserId}`, {
        method: 'PATCH',
        token: superAdminToken,
        body: { action: 'CHANGE_STATUS', status: 'ACTIVE' },
      }),
      { params: Promise.resolve({ id: standardUserId }) }
    );

    const freshSession = await createDatabaseSession({ userId: standardUserId });
    const freshCheckReq = makeAuthRequest('http://localhost:3000/api/auth/session', {
      token: freshSession.rawToken,
    });
    expect(await getAuthenticatedDatabaseActor(freshCheckReq)).not.toBeNull();

    const revokeReq = makeAuthRequest(
      `http://localhost:3000/api/super-admin/users/${standardUserId}`,
      {
        method: 'PATCH',
        token: superAdminToken,
        body: { action: 'REVOKE_SESSIONS' },
      }
    );
    const revokeRes = await patchUser(revokeReq, {
      params: Promise.resolve({ id: standardUserId }),
    });
    expect(revokeRes.status).toBe(200);
    expect(await getAuthenticatedDatabaseActor(freshCheckReq)).toBeNull();
  });

  it('8. Verifies RFC 6238 TOTP MFA generation, verification, and recovery code consumption', () => {
    const enrollment = generateTotpEnrollment(qaAdmin);
    expect(enrollment.secretBase32.length).toBeGreaterThan(16);
    expect(enrollment.otpauthUri).toContain('otpauth://totp/');

    const currentCode = generateTotpCode(enrollment.secretBase32);
    expect(currentCode).toMatch(/^\d{6}$/);
    expect(verifyTotpCode(enrollment.secretBase32, currentCode)).toBe(true);
    expect(verifyTotpCode(enrollment.secretBase32, '000000')).toBe(false);

    const recovery = generateRecoveryCodes(4);
    expect(recovery.plainCodes).toHaveLength(4);
    expect(recovery.hashedCodes).toHaveLength(4);

    const firstCode = recovery.plainCodes[0]!;
    const consume1 = verifyAndConsumeRecoveryCode(firstCode, recovery.hashedCodes);
    expect(consume1.matched).toBe(true);
    expect(consume1.remainingHashes).toHaveLength(3);

    // Reusing the same recovery code must fail
    const consumeAgain = verifyAndConsumeRecoveryCode(firstCode, consume1.remainingHashes);
    expect(consumeAgain.matched).toBe(false);
  });

  it('9. Redacts secret keys and passwords from administrative audit logs', async () => {
    const sensitiveCandidate = makeProviderKey();
    const fixturePassword = makePassword();
    await writeAuditLog({
      actorId: superAdminId,
      actorEmail: qaAdmin,
      actorRole: 'SUPER_ADMIN',
      action: 'SECURITY_REDACTION_TEST',
      targetType: 'PROVIDER_SECRET',
      metadata: {
        provider: 'GROQ',
        apiKey: sensitiveCandidate,
        password: fixturePassword,
        safeField: 'allowed-metadata-value',
      },
    });

    const auditReq = makeAuthRequest(
      'http://localhost:3000/api/super-admin/audit-logs?action=SECURITY_REDACTION_TEST',
      { token: superAdminToken }
    );
    const auditRes = await getAuditLogs(auditReq);
    expect(auditRes.status).toBe(200);
    const bodyText = await auditRes.text();

    expect(bodyText).toContain('SECURITY_REDACTION_TEST');
    expect(bodyText).toContain('allowed-metadata-value');
    expect(bodyText).not.toContain(sensitiveCandidate);
    expect(bodyText).not.toContain(fixturePassword);
  });

  it('10. Returns accurate PostgreSQL user and system counts in Super Admin Overview', async () => {
    const overviewReq = makeAuthRequest('http://localhost:3000/api/super-admin/overview', {
      token: superAdminToken,
    });
    const overviewRes = await getOverview(overviewReq);
    expect(overviewRes.status).toBe(200);
    const data = await overviewRes.json();

    expect(data.metrics.totalUsers).toBe(3);
    expect(data.metrics.superAdminCount).toBe(1);
    expect(data.metrics.adminCount).toBe(1);
    expect(data.metrics.standardUserCount).toBe(1);

    const usersReq = makeAuthRequest('http://localhost:3000/api/super-admin/users', {
      token: superAdminToken,
    });
    const usersRes = await getUsers(usersReq);
    expect(usersRes.status).toBe(200);
    const usersJson = await usersRes.json();
    expect(usersJson.users).toHaveLength(3);

    // Ensure passwordHash is never leaked in user objects
    expect(JSON.stringify(usersJson.users)).not.toContain('$argon2id$');
  });

  it('11. Formats masked key previews safely and encrypts with unique random IVs', () => {
    const enc1 = encryptSecret('test_secret_value_abcd', 1);
    const enc2 = encryptSecret('test_secret_value_abcd', 1);
    expect(enc1.encryptedValue).not.toBe(enc2.encryptedValue);
    expect(formatMaskedKeyPreview(enc1.lastFour)).toBe('••••••••abcd');

    const statusesPromise = getAllPublicProviderKeyStatuses();
    return expect(statusesPromise).resolves.toHaveLength(4);
  });

  it('12. Preserves secret access across actual APP_ENCRYPTION_KEY master key change and atomic rotation (K1 -> K2)', async () => {
    const originalMasterKey = process.env.APP_ENCRYPTION_KEY;
    const originalPrevKey = process.env.APP_ENCRYPTION_KEY_PREVIOUS;

    const masterKeyV1 = randomBytes(32).toString('hex');
    const masterKeyV2 = randomBytes(32).toString('hex');
    const rawGroqKey = makeProviderKey();
    const rawTotpSecret = generateTotpEnrollment(qaAdmin).base32Secret;

    try {
      // Step 1: Encrypt secrets under Master Key K1
      process.env.APP_ENCRYPTION_KEY = masterKeyV1;
      process.env.APP_ENCRYPTION_KEY_PREVIOUS = '';

      await upsertEncryptedProviderSecret({
        provider: 'GROQ',
        rawApiKey: rawGroqKey,
        enabled: true,
      });

      const mfaCipherV1 = encryptSecret(rawTotpSecret, 1, masterKeyV1);
      await prisma.user.update({
        where: { id: superAdminId },
        data: {
          mfaEnabled: true,
          mfaSecretEncrypted: mfaCipherV1.encryptedValue,
        },
      });

      // Step 2: Change actual APP_ENCRYPTION_KEY to K2 and move K1 to APP_ENCRYPTION_KEY_PREVIOUS
      process.env.APP_ENCRYPTION_KEY = masterKeyV2;
      process.env.APP_ENCRYPTION_KEY_PREVIOUS = masterKeyV1;

      // Verify transition read: previously encrypted secrets remain accessible via fallback chain
      const resolvedDuringTransition = await resolveProviderCredential('GROQ');
      expect(resolvedDuringTransition.source).toBe('DATABASE_VAULT');
      expect(resolvedDuringTransition.apiKey).toBe(rawGroqKey);

      // Step 3: Execute atomic rotateAllStoredSecrets() to re-encrypt everything under K2
      const rotation = await rotateAllStoredSecrets();
      expect(rotation.rotatedCount).toBeGreaterThanOrEqual(1);
      expect(rotation.rotatedMfaSecretsCount).toBeGreaterThanOrEqual(1);

      // Step 4: Remove APP_ENCRYPTION_KEY_PREVIOUS completely so ONLY K2 is active
      process.env.APP_ENCRYPTION_KEY_PREVIOUS = '';

      const resolvedAfterRotation = await resolveProviderCredential('GROQ');
      expect(resolvedAfterRotation.source).toBe('DATABASE_VAULT');
      expect(resolvedAfterRotation.apiKey).toBe(rawGroqKey);

      const updatedSuperAdmin = await prisma.user.findUniqueOrThrow({
        where: { id: superAdminId },
      });
      expect(decryptSecret(updatedSuperAdmin.mfaSecretEncrypted!, masterKeyV2, '')).toBe(
        rawTotpSecret
      );
      // Confirm old key K1 can no longer decrypt the rotated ciphertext
      expect(() =>
        decryptSecret(updatedSuperAdmin.mfaSecretEncrypted!, masterKeyV1, '')
      ).toThrow();
    } finally {
      if (originalMasterKey === undefined) delete process.env.APP_ENCRYPTION_KEY;
      else process.env.APP_ENCRYPTION_KEY = originalMasterKey;
      if (originalPrevKey === undefined) delete process.env.APP_ENCRYPTION_KEY_PREVIOUS;
      else process.env.APP_ENCRYPTION_KEY_PREVIOUS = originalPrevKey;
      await prisma.providerSecret.deleteMany({ where: { provider: 'GROQ' } });
      await prisma.user.update({
        where: { id: superAdminId },
        data: { mfaEnabled: false, mfaSecretEncrypted: null },
      });
    }
  });

  it('13. Permanently locks Super Admin bootstrap after initialization and rejects any default credentials', async () => {
    const statusRes = await getBootstrapStatus();
    const statusJson = await statusRes.json();
    expect(statusJson.bootstrapAvailable).toBe(false);
    expect(statusJson.superAdminExists).toBe(true);

    // Attempting POST /api/auth/bootstrap even with valid secret must fail with 403
    const bootReq = makeAuthRequest('http://localhost:3000/api/auth/bootstrap', {
      method: 'POST',
      body: {
        bootstrapSecret:
          process.env.SUPER_ADMIN_BOOTSTRAP_SECRET,
        fullName: 'Second Bootstrap Attempt',
        email: 'second.boot@goldvision.local',
        password: makePassword(),
      },
    });
    const bootRes = await postBootstrap(bootReq);
    expect(bootRes.status).toBe(403);

    // Attempting login with an unconfigured legacy account must fail with 401
    const defaultLoginReq = makeAuthRequest('http://localhost:3000/api/auth/login', {
      method: 'POST',
      body: {
        username: 'admin',
        password: makePassword(),
      },
    });
    const defaultLoginRes = await postLogin(defaultLoginReq);
    expect(defaultLoginRes.status).toBe(401);
  });

  it('14. Verifies all 8 requested chart timeframes (M1, M5, M15, M30, H1, H4, D1, W1) including W1 in System Settings and Signal Engine', async () => {
    expect(TIMEFRAMES).toEqual(['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1']);

    // Verify Super Admin System Settings accepts W1
    const sysReq = makeAuthRequest('http://localhost:3000/api/super-admin/system', {
      method: 'PUT',
      token: superAdminToken,
      body: { defaultChartTimeframe: 'W1' },
    });
    const sysRes = await putSystemSettings(sysReq);
    expect(sysRes.status).toBe(200);
    const sysJson = await sysRes.json();
    expect(sysJson.systemSetting.defaultChartTimeframe).toBe('W1');

    // Restore M15 default
    await putSystemSettings(
      makeAuthRequest('http://localhost:3000/api/super-admin/system', {
        method: 'PUT',
        token: superAdminToken,
        body: { defaultChartTimeframe: 'M15' },
      })
    );

    // Verify all 8 timeframes produce valid datasets, indicators, and signals
    const strategy = getStrategyById('preset-ema-trend');
    for (const tf of TIMEFRAMES) {
      const ds = await defaultProviderManager.getMarketDataset({
        timeframe: tf,
        limit: 120,
        allowDemoFallback: true,
      });
      expect(ds.timeframe).toBe(tf);
      expect(ds.candles.length).toBeGreaterThanOrEqual(60);

      const ind = computeAllIndicators(ds.candles, strategy.indicatorParams);
      expect(ind.summary.lastClose).toBeGreaterThan(1000);

      const sig = evaluateTechnicalSignal({
        candles: ds.candles,
        strategy,
        timeframe: tf,
        provider: ds.provider,
        providerName: ds.providerName,
        isDemo: ds.isDemo,
        isStale: ds.isStale,
      });
      expect(['BUY', 'SELL', 'NO_TRADE']).toContain(sig.direction);
    }
  });
});
