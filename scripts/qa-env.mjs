export const qaAdmin = 'admin@goldvision.local';

export function assertQaDatabase(value = process.env.DATABASE_URL) {
  const url = new URL(value ?? 'invalid:');
  const schema = url.searchParams.get('schema');
  if (url.protocol !== 'postgresql:' || url.hostname !== '127.0.0.1' ||
      url.port !== '55427' || url.pathname !== '/goldvision_qa' ||
      url.username !== 'goldvision_test' || !/^qa_[a-z0-9_]+$/.test(schema ?? '') ||
      url.searchParams.size !== 1) {
    throw new Error('GoldVision QA requires the dedicated loopback test database and a qa_ schema.');
  }
}

export function qaServerEnvironment(port) {
  assertQaDatabase();
  const required = ['AUTH_SECRET', 'APP_ENCRYPTION_KEY', 'GOLDVISION_QA_PASSWORD'];
  const missing = required.filter((name) => !process.env[name]);
  if (missing.length) throw new Error(`Missing GoldVision QA settings: ${missing.join(', ')}`);
  return {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(port),
    NEXT_TELEMETRY_DISABLED: '1',
    GROQ_API_KEY: '',
    TWELVE_DATA_API_KEY: '',
    SECONDARY_MARKET_API_KEY: '',
    TERTIARY_MARKET_API_KEY: '',
    APP_ENCRYPTION_KEY_PREVIOUS: '',
    SUPER_ADMIN_BOOTSTRAP_SECRET: '',
    ALLOW_DEMO_FALLBACK: 'true',
  };
}
