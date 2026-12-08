import { queryOptions } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { t } from '../../i18n';

export type OrderStatus = 'awaiting_payment' | 'payment_review' | 'paid' | 'shipped' | 'cancelled';

export interface Address {
  id: string;
  label: string;
  name: string;
  line1: string;
  line2: string;
  postcode: string;
  city: string;
  region: string;
  country: string;
  phone: string;
}

export type AddressInput = Omit<Address, 'id'>;

export interface Cart {
  items: {
    variantId: string;
    productName: string;
    variantName: string;
    quantity: number;
    unitPriceCents: number;
    lineCents: number;
    stock: number | null;
  }[];
  unavailable: number;
  itemsCents: number;
  units: number;
  zones: { id: string; name: string; priceCents: number; freeFromCents: number | null }[];
  terms: { text: string; version: number; accepted: boolean } | null;
  testingFees: { id: string; title: string; feeCents: number }[];
  orderFeeCents: number;
  checkoutFields: { label: string; required: boolean }[];
}

export type PaymentMethodView =
  | { id: string; kind: 'manual'; name: string; instructions: string }
  | {
      id: string;
      kind: 'crypto';
      chain: 'base' | 'ethereum' | 'solana';
      chainName: string;
      token: 'USDC' | 'EURC';
      address: string;
      contract: string;
    };

export interface Order {
  id: string;
  number: number;
  gbId: string;
  status: OrderStatus;
  currency: string;
  itemsCents: number;
  shippingCents: number;
  totalCents: number;
  paidCents: number;
  refundedCents: number;
  needsAddress: boolean;
  labelRequested: boolean;
  extraFields: { label: string; value: string }[];
  hasLabel: boolean;
  gbSlug: string | null;
  changeable: boolean;
  change: {
    requestedAt: string;
    items: {
      variantId: string;
      productName: string;
      variantName: string;
      quantity: number;
      lineCents: number;
    }[];
    totalCents: number | null;
  } | null;
  zoneName: string | null;
  address: AddressInput | null;
  tracking: string | null;
  carrier: string | null;
  trackingUrl: string | null;
  cancelReason: string | null;
  createdAt: string;
  paidAt: string | null;
  shippedAt: string | null;
  items: {
    variantId: string | null;
    productName: string;
    variantName: string;
    quantity: number;
    unitPriceCents: number;
    lineCents: number;
  }[];
  paymentMethods: PaymentMethodView[];
}

export interface OrderSummary {
  id: string;
  number: number;
  status: OrderStatus;
  totalCents: number;
  paidCents?: number;
  currency: string;
  createdAt: string;
  email?: string | null;
}

export interface Payment {
  id: string;
  orderId: string;
  kind: 'crypto' | 'manual';
  chain: string | null;
  txHash: string | null;
  explorerUrl: string | null;
  reference: string | null;
  expectedCents: number;
  check: 'pending' | 'ok' | 'short' | 'over' | 'failed' | 'used' | 'manual' | 'old';
  receivedUnits: string | null;
  decision: 'accepted' | 'rejected' | null;
  acceptedCents: number | null;
  note: string | null;
  createdAt: string;
  order?: { id: string; number: number; email: string | null; currency: string } | null;
}

export const ORDER_STATUS: Record<OrderStatus, { label: string; tone: 'neutral' | 'info' | 'ok' | 'warn' }> =
  {
    awaiting_payment: { label: t('Esperando pago'), tone: 'neutral' },
    payment_review: { label: t('Pago por revisar'), tone: 'warn' },
    paid: { label: t('Pagado · por enviar'), tone: 'info' },
    shipped: { label: t('Enviado'), tone: 'ok' },
    cancelled: { label: t('Cancelado'), tone: 'neutral' },
  };

/** What the payment check says, for admins, in plain words. */
export const CHECK_TEXT: Record<Payment['check'], { text: string; good: boolean }> = {
  pending: { text: t('Comprobando en la blockchain…'), good: false },
  ok: { text: t('Comprobado: importe exacto a la wallet del GB'), good: true },
  short: { text: t('Llega menos de lo esperado'), good: false },
  over: { text: t('Llega más de lo esperado'), good: false },
  failed: { text: t('No se encuentra un envío válido a la wallet'), good: false },
  used: { text: t('Ese hash ya pagó otro pedido'), good: false },
  manual: { text: t('Pago manual: compruébalo tú'), good: false },
  old: { text: t('Ese envío es anterior al pedido: no puede ser su pago'), good: false },
};

export const cartsQuery = queryOptions({
  queryKey: ['carts'],
  queryFn: () =>
    api<{ carts: { slug: string; name: string; lines: number; units: number }[] }>('/cart').then(
      (r) => r.carts,
    ),
});

export const cartQuery = (slug: string) =>
  queryOptions({
    queryKey: ['cart', slug],
    queryFn: () => api<{ cart: Cart }>(`/gbs/${encodeURIComponent(slug)}/cart`).then((r) => r.cart),
  });

export const addressesQuery = queryOptions({
  queryKey: ['addresses'],
  queryFn: () => api<{ addresses: Address[] }>('/addresses').then((r) => r.addresses),
});

export const ordersQuery = queryOptions({
  queryKey: ['orders'],
  queryFn: () => api<{ orders: OrderSummary[] }>('/orders').then((r) => r.orders),
});

export const orderQuery = (id: string) =>
  queryOptions({
    queryKey: ['order', id],
    queryFn: () => api<{ order: Order }>(`/orders/${id}`).then((r) => r.order),
  });

export const staffSummaryQuery = (gbId: string) =>
  queryOptions({
    queryKey: ['staff', 'gb', gbId, 'summary'],
    queryFn: () =>
      api<{
        paymentsToReview: number;
        toShip: number;
        orderedCents: number;
        paidCents: number;
        unpaidOver48h: number;
        toRefund: number;
      }>(`/staff/gbs/${gbId}/summary`),
  });

export const staffOrdersQuery = (gbId: string, estado: string, buscar: string) =>
  queryOptions({
    queryKey: ['staff', 'gb', gbId, 'orders', estado, buscar],
    queryFn: () =>
      api<{ orders: OrderSummary[] }>(
        `/staff/gbs/${gbId}/orders?${new URLSearchParams({ ...(estado ? { estado } : {}), ...(buscar ? { buscar } : {}) })}`,
      ).then((r) => r.orders),
  });

export const staffOrderQuery = (gbId: string, orderId: string) =>
  queryOptions({
    queryKey: ['staff', 'gb', gbId, 'order', orderId],
    queryFn: () =>
      api<{ order: Order & { email: string | null }; payments: Payment[] }>(
        `/staff/gbs/${gbId}/orders/${orderId}`,
      ),
  });

export const staffPaymentsQuery = (gbId: string) =>
  queryOptions({
    queryKey: ['staff', 'gb', gbId, 'payments'],
    queryFn: () => api<{ payments: Payment[] }>(`/staff/gbs/${gbId}/payments`).then((r) => r.payments),
  });

export const ordersApi = {
  setQuantity: (slug: string, variantId: string, quantity: number) =>
    api<{ cart: Cart }>(`/gbs/${encodeURIComponent(slug)}/cart/${variantId}`, {
      method: 'PUT',
      body: { quantity },
    }),
  placeOrder: (
    slug: string,
    body: { zoneId?: string | null; addressId?: string | null; acceptTerms?: boolean; extra?: string[] },
  ) => api<{ order: Order }>(`/gbs/${encodeURIComponent(slug)}/orders`, { body }),
  addAddress: (body: AddressInput) => api<{ id: string }>('/addresses', { body }),
  updateAddress: (id: string, body: AddressInput) => api(`/addresses/${id}`, { method: 'PUT', body }),
  deleteAddress: (id: string) => api(`/addresses/${id}`, { method: 'DELETE' }),
  pay: (orderId: string, body: { methodId: string; txHash?: string; reference?: string }) =>
    api<{ payment: { id: string } }>(`/orders/${orderId}/payments`, { body }),
  cancel: (orderId: string) => api(`/orders/${orderId}/cancel`, { method: 'POST' }),
  accept: (paymentId: string, amountCents?: number) =>
    api(`/staff/payments/${paymentId}/accept`, { body: amountCents ? { amountCents } : {} }),
  reject: (paymentId: string, note: string) => api(`/staff/payments/${paymentId}/reject`, { body: { note } }),
  ship: (gbId: string, orderId: string, tracking: string, carrier: string) =>
    api(`/staff/gbs/${gbId}/orders/${orderId}/ship`, { body: { tracking, carrier } }),
  setTracking: (gbId: string, orderId: string, tracking: string, carrier: string) =>
    api(`/staff/gbs/${gbId}/orders/${orderId}/tracking`, { method: 'PUT', body: { tracking, carrier } }),
  staffCancel: (gbId: string, orderId: string, reason: string) =>
    api(`/staff/gbs/${gbId}/orders/${orderId}/cancel`, { body: { reason } }),
};
