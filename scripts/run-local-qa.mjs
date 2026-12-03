import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { assertQaDatabase } from './qa-env.mjs';

assertQaDatabase();
const randomSecret = () => randomBytes(32).toString('hex');
const env = {
  ...process.env,
  NODE_ENV: 'test',
  AUTH_SECRET: randomSecret(),
  APP_ENCRYPTION_KEY: randomSecret(),
  APP_ENCRYPTION_KEY_PREVIOUS: '',
  SUPER_ADMIN_BOOTSTRAP_SECRET: randomSecret(),
  GOLDVISION_QA_PASSWORD: `Qa!${randomSecret()}`,
  NEXT_TELEMETRY_DISABLED: '1',
  GROQ_API_KEY: '',
  TWELVE_DATA_API_KEY: '',
  SECONDARY_MARKET_API_KEY: '',
  TERTIARY_MARKET_API_KEY: '',
  ALLOW_DEMO_FALLBACK: 'true',
};

const steps = [
  ['./node_modules/vitest/vitest.mjs', 'run'],
  ['scripts/verify-security-startup.mjs'],
  ['scripts/browser-e2e-verification.mjs'],
  ['scripts/browser-redesign-verification.mjs', ...process.argv.slice(2)],
  ['scripts/browser-phase4-verification.mjs'],
];

for (const args of steps) {
  const result = spawnSync(process.execPath, args, { env, stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
