import { createHash } from 'node:crypto';
import { z } from 'zod';

// Fingerprints of the retired defaults. Reject even explicitly configured copies.
const retiredDefaults = new Set([
  '0e05709eb14f2c0c98b2282aa3d699b6e2eea9cfab391a5ea713da0e2f34f94c',
  '74eb1a9d5b877e0c9e3696f3f44000f77367b410df6ec013961a52f2f1ef5775',
  '1be8e6854045855b36090102a65fa9fe31a9bbf58f9266072a0a67deab24dfb1',
  '48943ca3e3e7e1db843755eb155323deed95ac3e50aaf8fb1485086ad7b82e56',
]);

/** @param {string} value */
function isRetired(value) {
  return retiredDefaults.has(createHash('sha256').update(value).digest('hex'));
}

const secret = z.string().trim().min(32).max(256).refine(
  (value) => !isRetired(value) && !/^(.)\1+$/.test(value)
);
const optionalSecret = z.preprocess(
  (value) => typeof value === 'string' && value.trim() === '' ? undefined : value,
  secret.optional()
);

const ServerEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.string().default('3000'),
  DATABASE_URL: z.string().trim().refine((value) => {
    try {
      const url = new URL(value);
      return ['postgresql:', 'postgres:'].includes(url.protocol) &&
        Boolean(url.hostname && url.pathname.length > 1) &&
        !isRetired(decodeURIComponent(url.password));
    } catch {
      return false;
    }
  }),
  AUTH_SECRET: secret,
  APP_ENCRYPTION_KEY: secret,
  APP_ENCRYPTION_KEY_PREVIOUS: optionalSecret,
  SUPER_ADMIN_BOOTSTRAP_SECRET: optionalSecret,
  TWELVE_DATA_API_KEY: z.string().default(''),
  SECONDARY_MARKET_API_KEY: z.string().default(''),
  SECONDARY_MARKET_PROVIDER: z.enum(['alphavantage', 'finnhub']).default('alphavantage'),
  TERTIARY_MARKET_API_KEY: z.string().default(''),
  TERTIARY_MARKET_PROVIDER: z.enum(['goldapi', 'finnhub']).default('goldapi'),
  ALLOW_DEMO_FALLBACK: z.string().default('true').transform((v) => v !== 'false' && v !== '0'),
  GROQ_API_KEY: z.string().default(''),
  GROQ_MODEL: z.string().min(1).default('llama-3.3-70b-versatile'),
}).superRefine((env, ctx) => {
  const seen = new Set();
  for (const name of ['AUTH_SECRET', 'APP_ENCRYPTION_KEY', 'APP_ENCRYPTION_KEY_PREVIOUS', 'SUPER_ADMIN_BOOTSTRAP_SECRET']) {
    const value = env[/** @type {keyof typeof env} */ (name)];
    if (!value) continue;
    if (seen.has(value)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [name] });
    seen.add(value);
  }
});

export function getServerEnv() {
  const parsed = ServerEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((issue) => issue.path.join('.')))];
    throw new Error(`Invalid server configuration: ${names.join(', ')}`);
  }
  return parsed.data;
}

/**
 * Returns non-sensitive configuration metadata safe for diagnostics.
 * NEVER includes raw API keys, master encryption keys, or passwords.
 */
export function getPublicEnvDiagnostics() {
  const env = getServerEnv();
  return {
    nodeEnv: env.NODE_ENV,
    databaseConfigured: Boolean(env.DATABASE_URL),
    encryptionKeyConfigured: true,
    twelveDataConfigured: Boolean(env.TWELVE_DATA_API_KEY && env.TWELVE_DATA_API_KEY.trim().length > 5),
    secondaryProviderConfigured: Boolean(
      env.SECONDARY_MARKET_API_KEY && env.SECONDARY_MARKET_API_KEY.trim().length > 5
    ),
    secondaryProviderName: env.SECONDARY_MARKET_PROVIDER,
    tertiaryProviderConfigured: Boolean(
      env.TERTIARY_MARKET_API_KEY && env.TERTIARY_MARKET_API_KEY.trim().length > 5
    ),
    tertiaryProviderName: env.TERTIARY_MARKET_PROVIDER,
    allowDemoFallback: env.ALLOW_DEMO_FALLBACK,
    groqConfigured: Boolean(env.GROQ_API_KEY && env.GROQ_API_KEY.trim().length > 5),
    groqModel: env.GROQ_MODEL,
  };
}
