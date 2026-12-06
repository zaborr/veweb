import { describe, expect, it } from 'vitest';
import { lineTotal, tierProblems, unitPriceFor } from './pricing';

const tiers = [
  { minQuantity: 10, unitPrice: 3500 },
  { minQuantity: 5, unitPrice: 4000 },
];

describe('unitPriceFor', () => {
  it('uses the base price below the first tier', () => {
    expect(unitPriceFor(1, 4500, tiers)).toBe(4500);
    expect(unitPriceFor(4, 4500, tiers)).toBe(4500);
  });

  it('uses the highest tier reached, whatever their order', () => {
    expect(unitPriceFor(5, 4500, tiers)).toBe(4000);
    expect(unitPriceFor(9, 4500, tiers)).toBe(4000);
    expect(unitPriceFor(10, 4500, tiers)).toBe(3500);
    expect(unitPriceFor(50, 4500, tiers)).toBe(3500);
  });

  it('never charges more than the base price', () => {
    expect(unitPriceFor(5, 4500, [{ minQuantity: 5, unitPrice: 9000 }])).toBe(4500);
  });

  it('refuses a bad quantity', () => {
    expect(() => unitPriceFor(-1, 4500, tiers)).toThrow(RangeError);
    expect(() => unitPriceFor(1.5, 4500, tiers)).toThrow(RangeError);
  });
});

describe('lineTotal', () => {
  it('multiplies by the unit price of the quantity', () => {
    expect(lineTotal(2, 4500, tiers)).toBe(9000);
    expect(lineTotal(5, 4500, tiers)).toBe(20000);
    expect(lineTotal(0, 4500, tiers)).toBe(0);
  });
});

describe('tierProblems', () => {
  it('accepts good tiers', () => {
    expect(tierProblems(4500, tiers)).toEqual([]);
  });

  it('explains what is wrong', () => {
    expect(tierProblems(4500, [{ minQuantity: 1, unitPrice: 4000 }])).toContain(
      'Cada tramo empieza en 2 unidades o más.',
    );
    expect(tierProblems(4500, [{ minQuantity: 5, unitPrice: 5000 }])).toContain(
      'El precio de un tramo tiene que ser más bajo que el precio normal.',
    );
    expect(
      tierProblems(4500, [
        { minQuantity: 5, unitPrice: 4000 },
        { minQuantity: 5, unitPrice: 3900 },
      ]),
    ).toContain('Hay dos tramos desde 5 unidades.');
  });
});
