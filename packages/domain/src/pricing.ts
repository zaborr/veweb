import { assertCents, type Cents } from './money';

/** "From `minQuantity` units, each one costs `unitPrice`." */
export interface PriceTier {
  minQuantity: number;
  unitPrice: Cents;
}

/**
 * The unit price for `quantity` units: the tier with the highest minimum the
 * quantity reaches, or the base price when it reaches none. A tier never makes
 * a unit dearer than the base price.
 */
export function unitPriceFor(quantity: number, basePrice: Cents, tiers: readonly PriceTier[]): Cents {
  if (!Number.isSafeInteger(quantity) || quantity < 0) throw new RangeError(`Bad quantity: ${quantity}`);
  assertCents(basePrice);
  let price = basePrice;
  let reached = 0;
  for (const tier of tiers) {
    assertCents(tier.unitPrice);
    if (quantity >= tier.minQuantity && tier.minQuantity > reached) {
      reached = tier.minQuantity;
      price = tier.unitPrice;
    }
  }
  return Math.min(price, basePrice);
}

export function lineTotal(quantity: number, basePrice: Cents, tiers: readonly PriceTier[]): Cents {
  const total = quantity * unitPriceFor(quantity, basePrice, tiers);
  assertCents(total);
  return total;
}

/** Problems with a set of tiers, for the admin form. Empty when it is valid. */
export function tierProblems(basePrice: Cents, tiers: readonly PriceTier[]): string[] {
  const problems: string[] = [];
  const seen = new Set<number>();
  for (const tier of tiers) {
    if (!Number.isSafeInteger(tier.minQuantity) || tier.minQuantity < 2) {
      problems.push('Cada tramo empieza en 2 unidades o más.');
    }
    if (seen.has(tier.minQuantity)) problems.push(`Hay dos tramos desde ${tier.minQuantity} unidades.`);
    seen.add(tier.minQuantity);
    if (!Number.isSafeInteger(tier.unitPrice) || tier.unitPrice <= 0) {
      problems.push('El precio de cada tramo tiene que ser mayor que cero.');
    } else if (tier.unitPrice >= basePrice) {
      problems.push('El precio de un tramo tiene que ser más bajo que el precio normal.');
    }
  }
  return [...new Set(problems)];
}
