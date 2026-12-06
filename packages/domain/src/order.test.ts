import { describe, expect, it } from 'vitest';
import { orderTotals, shippingCost } from './order';

describe('shippingCost', () => {
  it('charges the zone price below its free threshold', () => {
    expect(shippingCost(5000, { priceCents: 1200, freeFromCents: 20000 })).toBe(1200);
    expect(shippingCost(20000, { priceCents: 1200, freeFromCents: 20000 })).toBe(0);
    expect(shippingCost(99999, { priceCents: 1200, freeFromCents: null })).toBe(1200);
    expect(shippingCost(5000, null)).toBe(0);
  });
});

describe('orderTotals', () => {
  it('prices each line by its own quantity and adds shipping', () => {
    const totals = orderTotals(
      [
        { quantity: 2, basePrice: 4500, tiers: [{ minQuantity: 5, unitPrice: 4000 }] },
        { quantity: 5, basePrice: 2800, tiers: [{ minQuantity: 5, unitPrice: 2500 }] },
      ],
      { priceCents: 1200, freeFromCents: null },
    );
    expect(totals.lines).toEqual([
      { quantity: 2, unitPrice: 4500, total: 9000 },
      { quantity: 5, unitPrice: 2500, total: 12500 },
    ]);
    expect(totals).toMatchObject({ items: 21500, shipping: 1200, total: 22700, units: 7 });
  });
});
