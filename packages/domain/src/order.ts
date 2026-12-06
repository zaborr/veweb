import { assertCents, type Cents } from './money';
import { lineTotal, unitPriceFor, type PriceTier } from './pricing';

export interface OrderLineInput {
  quantity: number;
  basePrice: Cents;
  tiers: readonly PriceTier[];
}

export interface ShippingZoneInput {
  priceCents: Cents;
  /** Free shipping from this amount of products; null = never free. */
  freeFromCents: Cents | null;
}

export interface OrderTotals {
  lines: { quantity: number; unitPrice: Cents; total: Cents }[];
  items: Cents;
  shipping: Cents;
  total: Cents;
  units: number;
}

/** Shipping of an order: the zone's price, or free from its threshold. */
export function shippingCost(itemsCents: Cents, zone: ShippingZoneInput | null): Cents {
  if (!zone) return 0;
  assertCents(zone.priceCents);
  if (zone.freeFromCents !== null && itemsCents >= zone.freeFromCents) return 0;
  return zone.priceCents;
}

/** The totals of an order, each line at the unit price its quantity reaches. */
export function orderTotals(lines: readonly OrderLineInput[], zone: ShippingZoneInput | null): OrderTotals {
  const priced = lines.map((l) => ({
    quantity: l.quantity,
    unitPrice: unitPriceFor(l.quantity, l.basePrice, l.tiers),
    total: lineTotal(l.quantity, l.basePrice, l.tiers),
  }));
  const items = priced.reduce((sum, l) => sum + l.total, 0);
  assertCents(items);
  const shipping = shippingCost(items, zone);
  return {
    lines: priced,
    items,
    shipping,
    total: items + shipping,
    units: priced.reduce((sum, l) => sum + l.quantity, 0),
  };
}

export type OrderStatus = 'awaiting_payment' | 'payment_review' | 'paid' | 'shipped' | 'cancelled';

/** What the customer has to do now, in plain words. */
export const ORDER_STATUS_TEXT: Record<OrderStatus, { title: string; next: string }> = {
  awaiting_payment: { title: 'Pendiente de pago', next: 'Paga tu pedido para que cuente.' },
  payment_review: { title: 'Comprobando tu pago', next: 'No tienes que hacer nada. Te avisaremos.' },
  paid: { title: 'Pagado', next: 'Lo enviaremos cuando llegue el material.' },
  shipped: { title: 'Enviado', next: 'Está de camino.' },
  cancelled: { title: 'Cancelado', next: 'Este pedido ya no sigue adelante.' },
};
