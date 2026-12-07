import { accounts, productVariants } from '@veweb/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createAccount, signedIn } from '../test/accounts';
import { TEST_DATABASE_URL, useTestApi } from '../test/helpers';

const ADDRESS = {
  name: 'Ana Pérez',
  line1: 'Calle Mayor 1, 2º B',
  postcode: '31001',
  city: 'Pamplona',
  country: 'España',
  phone: '+34 600 000 000',
};
const BASE_WALLET = '0x1111111111111111111111111111111111111111';

describe.skipIf(!TEST_DATABASE_URL)('carts and orders', () => {
  const t = useTestApi();
  const db = t.deps.db;

  async function setup(options: { terms?: string; zone?: boolean; stock?: number | null } = {}) {
    await createAccount(t, 'sara@example.com', { superadmin: true });
    const admin = await signedIn(t, 'sara@example.com', true);
    const gb = (await admin.call('POST', '/admin/gbs', { name: 'Diciembre' })).body?.gb as { id: string };
    await admin.call('POST', `/staff/gbs/${gb.id}/products`, {
      name: 'Producto A',
      variants: [
        {
          name: '10 mg',
          priceCents: 4500,
          stock: options.stock === undefined ? 3 : options.stock,
          tiers: [{ minQuantity: 3, unitPriceCents: 4000 }],
        },
      ],
    });
    const catalog = await admin.call('GET', `/staff/gbs/${gb.id}/catalog`);
    const variantId = catalog.body?.products[0].variants[0].id as string;
    if (options.terms) await admin.call('PATCH', `/staff/gbs/${gb.id}`, { terms: options.terms });
    let zoneId: string | undefined;
    if (options.zone) {
      zoneId = (
        await admin.call('POST', `/staff/gbs/${gb.id}/zones`, {
          name: 'España',
          priceCents: 1200,
          freeFromCents: 50000,
        })
      ).body?.zone.id;
    }
    await admin.call('POST', `/staff/gbs/${gb.id}/methods`, {
      kind: 'crypto',
      chain: 'base',
      token: 'USDC',
      address: BASE_WALLET,
    });
    await admin.call('POST', `/staff/gbs/${gb.id}/status`, { action: 'open' });
    await createAccount(t, 'ana@example.com');
    const ana = await signedIn(t, 'ana@example.com');
    return { admin, gb, variantId, zoneId, ana };
  }

  it('keeps a priced cart and refuses more than the stock', async () => {
    const { ana, variantId } = await setup();
    const two = await ana.call('PUT', `/gbs/diciembre/cart/${variantId}`, { quantity: 2 });
    expect(two.body?.cart).toMatchObject({ itemsCents: 9000, units: 2 });
    const three = await ana.call('PUT', `/gbs/diciembre/cart/${variantId}`, { quantity: 3 });
    expect(three.body?.cart.items[0]).toMatchObject({ unitPriceCents: 4000, lineCents: 12000 });
    const four = await ana.call('PUT', `/gbs/diciembre/cart/${variantId}`, { quantity: 4 });
    expect(four.status).toBe(409);
    expect(four.body?.error.message).toBe('Solo quedan 3 unidades de Producto A.');
  });

  it('places an order: conditions, zone and address, stock taken, cart emptied', async () => {
    const { ana, variantId, zoneId } = await setup({ terms: 'Las condiciones', zone: true });
    await ana.call('PUT', `/gbs/diciembre/cart/${variantId}`, { quantity: 2 });
    const cart = await ana.call('GET', '/gbs/diciembre/cart');
    expect(cart.body?.cart.terms).toEqual({ text: 'Las condiciones', version: 2, accepted: false });

    expect((await ana.call('POST', '/gbs/diciembre/orders', { zoneId })).body?.error.code).toBe(
      'accept_terms',
    );
    expect((await ana.call('POST', '/gbs/diciembre/orders', { acceptTerms: true })).body?.error.code).toBe(
      'zone_required',
    );
    expect(
      (await ana.call('POST', '/gbs/diciembre/orders', { acceptTerms: true, zoneId })).body?.error.code,
    ).toBe('address_required');

    const addressId = (await ana.call('POST', '/addresses', ADDRESS)).body?.id as string;
    const placed = await ana.call('POST', '/gbs/diciembre/orders', { acceptTerms: true, zoneId, addressId });
    expect(placed.status).toBe(201);
    expect(placed.body?.order).toMatchObject({
      status: 'awaiting_payment',
      itemsCents: 9000,
      shippingCents: 1200,
      totalCents: 10200,
      zoneName: 'España',
      address: { ...ADDRESS, line2: '', region: '', label: 'Casa' },
      items: [{ productName: 'Producto A', variantName: '10 mg', quantity: 2, unitPriceCents: 4500 }],
    });
    expect(placed.body?.order.paymentMethods[0]).toMatchObject({
      kind: 'crypto',
      chain: 'base',
      token: 'USDC',
      address: BASE_WALLET,
    });

    const [variant] = await db.select().from(productVariants).where(eq(productVariants.id, variantId));
    expect(variant?.stock).toBe(1);
    expect((await ana.call('GET', '/gbs/diciembre/cart')).body?.cart.items).toEqual([]);
    expect((await ana.call('GET', '/gbs/diciembre/cart')).body?.cart.terms.accepted).toBe(true);
  });

  it('needs a confirmed email to order', async () => {
    const { variantId } = await setup();
    await createAccount(t, 'nuevo@example.com');
    await db.update(accounts).set({ emailVerifiedAt: null }).where(eq(accounts.email, 'nuevo@example.com'));
    const nuevo = await signedIn(t, 'nuevo@example.com');
    await nuevo.call('PUT', `/gbs/diciembre/cart/${variantId}`, { quantity: 1 });
    expect((await nuevo.call('POST', '/gbs/diciembre/orders', {})).body?.error.code).toBe('verify_email');
  });

  it('lets only one of two buyers take the last units', async () => {
    const { ana, variantId } = await setup();
    await createAccount(t, 'luis@example.com');
    const luis = await signedIn(t, 'luis@example.com');
    await ana.call('PUT', `/gbs/diciembre/cart/${variantId}`, { quantity: 2 });
    await luis.call('PUT', `/gbs/diciembre/cart/${variantId}`, { quantity: 2 });
    const results = await Promise.all([
      ana.call('POST', '/gbs/diciembre/orders', {}),
      luis.call('POST', '/gbs/diciembre/orders', {}),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const [variant] = await db.select().from(productVariants).where(eq(productVariants.id, variantId));
    expect(variant?.stock).toBe(1);
  });

  it('cancels an unpaid order and gives the units back', async () => {
    const { ana, variantId } = await setup();
    await ana.call('PUT', `/gbs/diciembre/cart/${variantId}`, { quantity: 2 });
    const id = (await ana.call('POST', '/gbs/diciembre/orders', {})).body?.order.id as string;
    expect((await ana.call('POST', `/orders/${id}/cancel`)).status).toBe(204);
    expect((await ana.call('GET', `/orders/${id}`)).body?.order.status).toBe('cancelled');
    expect((await ana.call('POST', `/orders/${id}/cancel`)).status).toBe(409);
    const [variant] = await db.select().from(productVariants).where(eq(productVariants.id, variantId));
    expect(variant?.stock).toBe(3);
  });

  it('keeps orders private to their customer', async () => {
    const { ana, variantId } = await setup({ stock: null });
    await ana.call('PUT', `/gbs/diciembre/cart/${variantId}`, { quantity: 1 });
    const id = (await ana.call('POST', '/gbs/diciembre/orders', {})).body?.order.id as string;
    await createAccount(t, 'luis@example.com');
    const luis = await signedIn(t, 'luis@example.com');
    expect((await luis.call('GET', `/orders/${id}`)).status).toBe(404);
    expect((await ana.call('GET', '/orders')).body?.orders).toHaveLength(1);
  });

  it('takes no orders when the GB is closed', async () => {
    const { admin, gb, ana, variantId } = await setup();
    await ana.call('PUT', `/gbs/diciembre/cart/${variantId}`, { quantity: 1 });
    expect((await ana.call('POST', '/gbs/diciembre/orders', {})).status).toBe(201);
    await ana.call('PUT', `/gbs/diciembre/cart/${variantId}`, { quantity: 1 });
    await admin.call('POST', `/staff/gbs/${gb.id}/status`, { action: 'close' });
    // Ana has an order, so she still sees the GB; it takes no more.
    expect((await ana.call('POST', '/gbs/diciembre/orders', {})).body?.error.code).toBe('gb_closed');
  });

  it('checks that a wallet belongs to the chosen network', async () => {
    const { admin, gb } = await setup();
    const res = await admin.call('POST', `/staff/gbs/${gb.id}/methods`, {
      kind: 'crypto',
      chain: 'solana',
      token: 'USDC',
      address: BASE_WALLET,
    });
    expect(res.status).toBe(400);
    expect(res.body?.error.fields.address).toMatch(/no es de esta red/);
  });
});
