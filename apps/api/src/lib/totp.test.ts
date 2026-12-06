import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  matchTotp,
  newRecoveryCodes,
  normalizeRecoveryCode,
  otpauthUrl,
  stepAt,
  totpCode,
} from './totp';

// RFC 6238 test secret ("12345678901234567890") and its SHA-1 vectors.
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('totp', () => {
  it('round-trips base32', () => {
    const bytes = Buffer.from('veweb-secret-bytes!!');
    expect(base32Decode(base32Encode(bytes))).toEqual(bytes);
    expect(base32Decode('JBSW Y3DP-EHPK3PXP')).toEqual(base32Decode('JBSWY3DPEHPK3PXP'));
  });

  it('matches the RFC 6238 vectors (6 digits)', () => {
    expect(totpCode(RFC_SECRET, stepAt(new Date(59_000)))).toBe('287082');
    expect(totpCode(RFC_SECRET, stepAt(new Date(1_111_111_109_000)))).toBe('081804');
    expect(totpCode(RFC_SECRET, stepAt(new Date(2_000_000_000_000)))).toBe('279037');
  });

  it('accepts one step of drift and refuses a used step', () => {
    const now = new Date('2026-12-01T10:00:00Z');
    const step = stepAt(now);
    expect(matchTotp(RFC_SECRET, totpCode(RFC_SECRET, step), now, 0)).toBe(step);
    expect(matchTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 1), now, 0)).toBe(step - 1);
    expect(matchTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 2), now, 0)).toBeNull();
    expect(matchTotp(RFC_SECRET, totpCode(RFC_SECRET, step), now, step)).toBeNull();
    expect(matchTotp(RFC_SECRET, '12 34', now, 0)).toBeNull();
  });

  it('builds the otpauth link for the QR code', () => {
    const url = otpauthUrl('JBSWY3DPEHPK3PXP', 'ana@example.com');
    expect(url).toMatch(/^otpauth:\/\/totp\/veweb:ana%40example\.com\?secret=JBSWY3DPEHPK3PXP&issuer=veweb/);
  });

  it('makes ten distinct recovery codes', () => {
    const codes = newRecoveryCodes();
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) expect(code).toMatch(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
    expect(normalizeRecoveryCode(' ab12-cd34 ')).toBe('AB12CD34');
  });
});
