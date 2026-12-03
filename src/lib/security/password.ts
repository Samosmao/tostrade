import { randomBytes, timingSafeEqual } from 'node:crypto';
import { argon2id } from '@noble/hashes/argon2';

const ARGON2_TIME_COST = 2;
const ARGON2_MEMORY_KIB = 4096; // 4 MiB per hash (fast in tests while resistant to GPU cracking)
const ARGON2_PARALLELISM = 1;
const ARGON2_KEY_LEN = 32;

/**
 * Hashes a password using RFC 9106 Argon2id and encodes it as a standard PHC string:
 * `$argon2id$v=19$m=4096,t=2,p=1$<saltB64>$<hashB64>`
 */
export function hashPassword(plainPassword: string): string {
  if (!plainPassword || plainPassword.length < 8) {
    throw new Error('Password must be at least 8 characters long.');
  }
  const salt = new Uint8Array(randomBytes(16));
  const passwordBytes = new TextEncoder().encode(plainPassword);
  const derived = argon2id(passwordBytes, salt, {
    t: ARGON2_TIME_COST,
    m: ARGON2_MEMORY_KIB,
    p: ARGON2_PARALLELISM,
    dkLen: ARGON2_KEY_LEN,
  });

  const saltB64 = Buffer.from(salt).toString('base64url');
  const hashB64 = Buffer.from(derived).toString('base64url');
  return `$argon2id$v=19$m=${ARGON2_MEMORY_KIB},t=${ARGON2_TIME_COST},p=${ARGON2_PARALLELISM}$${saltB64}$${hashB64}`;
}

/**
 * Verifies a plaintext password against a stored Argon2id PHC hash in constant time.
 */
export function verifyPassword(plainPassword: string, storedPhc: string): boolean {
  try {
    if (!plainPassword || !storedPhc || !storedPhc.startsWith('$argon2id$')) {
      return false;
    }
    const parts = storedPhc.split('$');
    // ['', 'argon2id', 'v=19', 'm=4096,t=2,p=1', '<saltB64>', '<hashB64>']
    if (parts.length !== 6) return false;

    const paramsStr = parts[3]!;
    const saltB64 = parts[4]!;
    const expectedHashB64 = parts[5]!;

    let m = ARGON2_MEMORY_KIB;
    let t = ARGON2_TIME_COST;
    let p = ARGON2_PARALLELISM;

    for (const kv of paramsStr.split(',')) {
      const [k, v] = kv.split('=');
      if (k === 'm') m = Number(v);
      if (k === 't') t = Number(v);
      if (k === 'p') p = Number(v);
    }

    const salt = new Uint8Array(Buffer.from(saltB64, 'base64url'));
    const expectedHash = Buffer.from(expectedHashB64, 'base64url');
    const passwordBytes = new TextEncoder().encode(plainPassword);

    const computed = argon2id(passwordBytes, salt, {
      t,
      m,
      p,
      dkLen: expectedHash.length,
    });

    const computedBuf = Buffer.from(computed);
    if (computedBuf.length !== expectedHash.length) return false;
    return timingSafeEqual(computedBuf, expectedHash);
  } catch {
    return false;
  }
}

export function validatePasswordStrength(password: string): {
  valid: boolean;
  reason?: string;
  error?: string;
} {
  if (typeof password !== 'string' || password.length < 10) {
    const msg = 'Password must be at least 10 characters long.';
    return { valid: false, reason: msg, error: msg };
  }
  if (password.length > 128) {
    const msg = 'Password must not exceed 128 characters.';
    return { valid: false, reason: msg, error: msg };
  }
  return { valid: true };
}
