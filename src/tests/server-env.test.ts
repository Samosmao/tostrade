import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getServerEnv } from '@/lib/env';
import { verifyBootstrapSecret } from '@/lib/security/auth';

const secret = () => randomBytes(32).toString('hex');
const database = 'postgresql://qa_fixture@127.0.0.1:55427/goldvision_qa';

function configure() {
  vi.stubEnv('DATABASE_URL', database);
  vi.stubEnv('AUTH_SECRET', secret());
  vi.stubEnv('APP_ENCRYPTION_KEY', secret());
  vi.stubEnv('APP_ENCRYPTION_KEY_PREVIOUS', '');
  vi.stubEnv('SUPER_ADMIN_BOOTSTRAP_SECRET', '');
}

afterEach(() => vi.unstubAllEnvs());

describe('Fail-closed server settings', () => {
  it.each(['DATABASE_URL', 'AUTH_SECRET', 'APP_ENCRYPTION_KEY'])(
    'rejects absent %s',
    (name) => {
      configure();
      vi.stubEnv(name, undefined);
      expect(() => getServerEnv()).toThrow(`Invalid server configuration: ${name}`);
    }
  );

  it('rejects malformed configuration without echoing its values', () => {
    configure();
    const invalidValue = secret();
    vi.stubEnv('DATABASE_URL', invalidValue);
    expect(() => getServerEnv()).toThrow(/^Invalid server configuration: DATABASE_URL$/);
  });

  it('rejects weak and reused security keys', () => {
    configure();
    vi.stubEnv('AUTH_SECRET', 'a'.repeat(64));
    expect(() => getServerEnv()).toThrow('AUTH_SECRET');
    vi.stubEnv('AUTH_SECRET', process.env.APP_ENCRYPTION_KEY);
    expect(() => getServerEnv()).toThrow('APP_ENCRYPTION_KEY');
  });

  it('keeps bootstrap disabled until configured with a distinct secret', () => {
    configure();
    const bootstrap = secret();
    expect(getServerEnv().SUPER_ADMIN_BOOTSTRAP_SECRET).toBeUndefined();
    expect(verifyBootstrapSecret(bootstrap)).toBe(false);
    vi.stubEnv('SUPER_ADMIN_BOOTSTRAP_SECRET', bootstrap);
    expect(verifyBootstrapSecret(secret())).toBe(false);
    expect(verifyBootstrapSecret(bootstrap)).toBe(true);
  });
});
