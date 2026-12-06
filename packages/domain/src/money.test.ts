import { describe, expect, it } from 'vitest';
import { formatCents, parseCents, sumCents } from './money';

describe('parseCents', () => {
  it('reads amounts with a comma or a dot', () => {
    expect(parseCents('12,50')).toBe(1250);
    expect(parseCents('12.5')).toBe(1250);
    expect(parseCents(' 12 ')).toBe(1200);
    expect(parseCents('0,07')).toBe(7);
  });

  it('refuses what is not an amount', () => {
    expect(parseCents('')).toBeNull();
    expect(parseCents('12,345')).toBeNull();
    expect(parseCents('-3')).toBeNull();
    expect(parseCents('1e3')).toBeNull();
    expect(parseCents('doce')).toBeNull();
  });
});

describe('formatCents', () => {
  it('writes a decimal comma and groups thousands', () => {
    expect(formatCents(1250)).toBe('12,50');
    expect(formatCents(7)).toBe('0,07');
    expect(formatCents(486000)).toBe('4.860,00');
    expect(formatCents(123456789)).toBe('1.234.567,89');
    expect(formatCents(-500)).toBe('-5,00');
  });

  it('refuses fractions of a cent', () => {
    expect(() => formatCents(1.5)).toThrow(RangeError);
  });
});

describe('sumCents', () => {
  it('adds whole cents', () => {
    expect(sumCents([10, 20, 30])).toBe(60);
    expect(sumCents([])).toBe(0);
  });

  it('refuses floats', () => {
    expect(() => sumCents([0.1, 0.2])).toThrow(RangeError);
  });
});
