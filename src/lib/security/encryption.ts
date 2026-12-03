import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { getServerEnv } from '@/lib/env';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12; // 96-bit nonce recommended by NIST SP 800-38D for AES-GCM

function derive256BitKey(rawKeyMaterial: string): Buffer {
  const trimmed = rawKeyMaterial.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  return createHash('sha256').update(trimmed, 'utf8').digest();
}

function getMasterKeyBuffer(overrideKey?: string): Buffer {
  const raw = overrideKey ?? getServerEnv().APP_ENCRYPTION_KEY;
  if (!raw || raw.trim().length < 32) {
    throw new Error('APP_ENCRYPTION_KEY is missing or too short (minimum 32 chars required).');
  }
  return derive256BitKey(raw);
}

export interface EncryptedSecretEnvelope {
  encryptedValue: string;
  encryptionVersion: number;
  lastFour: string;
  maskedPreview: string;
}

/**
 * Formats a 4-character suffix into the required masked display preview (`••••••••abcd`).
 * Never exposes the complete stored API key.
 */
export function formatMaskedKeyPreview(lastFour: string | null | undefined): string {
  if (!lastFour) return '••••••••';
  return `••••••••${lastFour.slice(-4)}`;
}

/**
 * Encrypts a sensitive API key or MFA secret using AES-256-GCM with a unique random 96-bit IV.
 * Envelope format: `v<version>:<ivHex>:<authTagHex>:<ciphertextHex>`
 */
export function encryptSecret(
  plaintext: string,
  encryptionVersion = 1,
  overrideMasterKey?: string
): EncryptedSecretEnvelope {
  const clean = plaintext.trim();
  if (!clean) {
    throw new Error('Cannot encrypt an empty secret value.');
  }

  const key = getMasterKeyBuffer(overrideMasterKey);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);

  const encryptedBuf = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const lastFour = clean.length >= 4 ? clean.slice(-4) : clean;
  const encryptedValue = `v${encryptionVersion}:${iv.toString('hex')}:${authTag.toString('hex')}:${encryptedBuf.toString('hex')}`;

  return {
    encryptedValue,
    encryptionVersion,
    lastFour,
    maskedPreview: formatMaskedKeyPreview(lastFour),
  };
}

/**
 * Decrypts an AES-256-GCM envelope on the server.
 * Supports key rotation by attempting the current `APP_ENCRYPTION_KEY` first and
 * falling back to `APP_ENCRYPTION_KEY_PREVIOUS` if configured.
 */
export function decryptSecret(
  encryptedValue: string,
  overrideCurrentKey?: string,
  overridePreviousKey?: string
): string {
  const parts = encryptedValue.split(':');
  if (parts.length !== 4 || !parts[0]?.startsWith('v')) {
    throw new Error('Malformed encrypted secret envelope.');
  }

  const iv = Buffer.from(parts[1]!, 'hex');
  const authTag = Buffer.from(parts[2]!, 'hex');
  const ciphertext = Buffer.from(parts[3]!, 'hex');

  const candidateKeys: Buffer[] = [getMasterKeyBuffer(overrideCurrentKey)];
  const prevRaw = overridePreviousKey ?? getServerEnv().APP_ENCRYPTION_KEY_PREVIOUS;
  if (prevRaw && prevRaw.trim().length >= 32) {
    candidateKeys.push(derive256BitKey(prevRaw));
  }

  for (const key of candidateKeys) {
    try {
      const decipher = createDecipheriv(ALGORITHM, key, iv);
      decipher.setAuthTag(authTag);
      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      return decrypted.toString('utf8');
    } catch {
      // Try next key in rotation chain
    }
  }

  throw new Error('Failed to decrypt secret: authentication tag mismatch or invalid master key.');
}
