import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateRandomHexToken(byteLength = 24): string {
  return randomBytes(byteLength).toString('hex');
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';

  for (let i = 0; i < buffer.length; i++) {
    value = (value << 8) | buffer[i]!;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(base32Str: string): Buffer {
  const cleaned = base32Str.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]!);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/**
 * Generates a new 160-bit Base32 TOTP secret and standard `otpauth://` URI.
 */
export function generateTotpEnrollment(email: string, issuer = 'Tos Trade') {
  const secretBytes = randomBytes(20);
  const base32Secret = base32Encode(secretBytes);
  const otpauthUrl = `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email)}?secret=${base32Secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
  return {
    base32Secret,
    secretBase32: base32Secret,
    otpauthUrl,
    otpauthUri: otpauthUrl,
  };
}

/**
 * Generates a 6-digit RFC 6238 TOTP code for a given timestamp.
 */
export function generateTotpCode(base32Secret: string, timestampMs = Date.now()): string {
  const key = base32Decode(base32Secret);
  const counter = Math.floor(timestampMs / 1000 / 30);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigInt64BE(BigInt(counter), 0);

  const hmac = createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const binary =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);

  const otp = binary % 1_000_000;
  return String(otp).padStart(6, '0');
}

/**
 * Verifies a 6-digit TOTP code within +/- `windowSteps` 30-second intervals.
 */
export function verifyTotpCode(
  base32Secret: string,
  code: string,
  timestampMs = Date.now(),
  windowSteps = 1
): boolean {
  const cleanCode = code.trim();
  if (!/^\d{6}$/.test(cleanCode)) return false;

  for (let w = -windowSteps; w <= windowSteps; w++) {
    const candidate = generateTotpCode(base32Secret, timestampMs + w * 30_000);
    const a = Buffer.from(candidate, 'utf8');
    const b = Buffer.from(cleanCode, 'utf8');
    if (a.length === b.length && timingSafeEqual(a, b)) {
      return true;
    }
  }
  return false;
}

function hashRecoveryCode(code: string): string {
  return createHash('sha256')
    .update(code.toUpperCase().replace(/[^A-Z0-9]/g, ''), 'utf8')
    .digest('hex');
}

/**
 * Generates 8 single-use recovery codes (e.g. `GV9A-4K2M`) and their SHA-256 hashes.
 */
export function generateRecoveryCodes(count = 8): {
  plainCodes: string[];
  hashedCodes: string[];
  hashedCodesJson: string;
} {
  const plainCodes: string[] = [];
  const hashes: string[] = [];

  for (let i = 0; i < count; i++) {
    const raw = base32Encode(randomBytes(5)).slice(0, 8);
    const formatted = `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
    plainCodes.push(formatted);
    hashes.push(hashRecoveryCode(formatted));
  }

  return {
    plainCodes,
    hashedCodes: hashes,
    hashedCodesJson: JSON.stringify(hashes),
  };
}

/**
 * Verifies and consumes a single-use recovery code.
 */
export function verifyAndConsumeRecoveryCode(
  codeAttempt: string,
  hashedCodesInput: string | string[] | null | undefined
): {
  valid: boolean;
  matched: boolean;
  remainingHashes: string[];
  remainingCodesJson: string;
} {
  if (!hashedCodesInput || !codeAttempt) {
    return {
      valid: false,
      matched: false,
      remainingHashes: [],
      remainingCodesJson: '[]',
    };
  }
  try {
    const hashes = Array.isArray(hashedCodesInput)
      ? hashedCodesInput
      : (JSON.parse(hashedCodesInput) as string[]);
    const targetHash = hashRecoveryCode(codeAttempt);
    const idx = hashes.findIndex((h) => h === targetHash);
    if (idx === -1) {
      return {
        valid: false,
        matched: false,
        remainingHashes: hashes,
        remainingCodesJson: JSON.stringify(hashes),
      };
    }
    const remaining = hashes.filter((_, i) => i !== idx);
    return {
      valid: true,
      matched: true,
      remainingHashes: remaining,
      remainingCodesJson: JSON.stringify(remaining),
    };
  } catch {
    return {
      valid: false,
      matched: false,
      remainingHashes: [],
      remainingCodesJson: '[]',
    };
  }
}
