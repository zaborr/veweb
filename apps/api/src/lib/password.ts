import { scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { hash, verify } from '@node-rs/argon2';

/** OWASP's Argon2id baseline: 19 MiB, 2 passes, 1 lane. */
const ARGON2 = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2);
}

const scrypt = promisify(scryptCallback) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;
/** How the bot hashed web passwords ("salt:hash", base64). */
const BOT_SCRYPT = { N: 16_384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export interface PasswordCheck {
  ok: boolean;
  /** The stored hash is the bot's scrypt: store an Argon2id one now. */
  needsRehash: boolean;
}

export async function checkPassword(password: string, stored: string | null): Promise<PasswordCheck> {
  if (!stored) return { ok: false, needsRehash: false };
  if (stored.startsWith('$argon2')) {
    const ok = await verify(stored, password).catch(() => false);
    return { ok, needsRehash: false };
  }
  const [salt, expectedText] = stored.split(':');
  if (!salt || !expectedText) return { ok: false, needsRehash: false };
  const expected = Buffer.from(expectedText, 'base64');
  const actual = await scrypt(password, Buffer.from(salt, 'base64'), expected.length, BOT_SCRYPT);
  const ok = actual.length === expected.length && timingSafeEqual(actual, expected);
  return { ok, needsRehash: ok };
}

/** Hashes the bot used, for tests and the migration script. */
export async function botScryptHash(password: string, salt: Buffer): Promise<string> {
  const derived = await scrypt(password, salt, 32, BOT_SCRYPT);
  return `${salt.toString('base64')}:${derived.toString('base64')}`;
}

/** Passwords everyone tries first. Refused whatever their length. */
const COMMON = new Set([
  '1234567890',
  '0123456789',
  '12345678910',
  '1111111111',
  '0000000000',
  'qwertyuiop',
  'contraseña',
  'contrasena',
  'contraseña1',
  'contrasena1',
  'password123',
  'password1234',
  'passwordpassword',
  'iloveyou123',
  'abcdefghij',
  'abc1234567',
  'qwerty1234',
  'qwerty12345',
  'asdfghjkl1',
  '1q2w3e4r5t',
  'aaaaaaaaaa',
  'veweb12345',
  'tequiero123',
]);

/** Why a new password is not acceptable, in plain words; null when it is fine. */
export function passwordProblem(password: string, email?: string | null): string | null {
  if (password.length < 10) return 'La contraseña tiene que tener al menos 10 caracteres.';
  if (password.length > 200) return 'La contraseña es demasiado larga (máximo 200 caracteres).';
  const lower = password.toLowerCase();
  if (COMMON.has(lower) || /^(.)\1+$/.test(password)) {
    return 'Esa contraseña es de las que todo el mundo prueba. Elige otra.';
  }
  const user = email?.split('@')[0]?.toLowerCase();
  if (user && user.length >= 4 && lower.includes(user)) {
    return 'La contraseña no puede contener tu correo.';
  }
  return null;
}
