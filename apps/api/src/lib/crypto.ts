import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** A random secret for links and cookies: 32 bytes, URL-safe. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** What is stored instead of a token: anyone reading the database cannot use it. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Encrypts personal data (addresses, phones, TOTP secrets) with AES-256-GCM.
 * Output: "v1:" + base64(iv | tag | ciphertext). The version leaves room to
 * change the key later.
 */
export function encryptText(key: Buffer, plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `v1:${Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64')}`;
}

export function decryptText(key: Buffer, stored: string): string {
  if (!stored.startsWith('v1:')) throw new Error('Unknown encrypted format');
  const raw = Buffer.from(stored.slice(3), 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}

/**
 * The data key. Production requires DATA_ENCRYPTION_KEY (checked at start);
 * development and tests fall back to a fixed key so they work out of the box.
 */
export function dataKey(configured: string | undefined): Buffer {
  return configured
    ? Buffer.from(configured, 'base64')
    : createHash('sha256').update('veweb development key, never for production').digest();
}
