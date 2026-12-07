import { describe, expect, it } from 'vitest';
import { createAccount, signedIn } from '../test/accounts';
import { TEST_DATABASE_URL, useTestApi } from '../test/helpers';

describe.skipIf(!TEST_DATABASE_URL)('orders made by the organisers', () => {
  const t = useTestApi();

  it('makes an order for someone, who is told, then gives the address and pays', async () => {
    await createAccount(t, 'sara@example.com', { superadmin: true });
    const admin = await signedIn(t, 'sara@example.com', true);
    const gb = (await admin.call('POST', '/admin/gbs', { name: 'Diciembre' })).body?.gb as { id: string };
    await admin.call('POST', `/staff/gbs/${gb.id}/products`, {
      name: 'Producto A',
      variants: [{ name: 'V', priceCents: 1000, stock: 3, tiers: [{ minQuantity: 2, unitPriceCents: 900 }] }],
    });
    const variantId = (await admin.call('GET', `/staff/gbs/${gb.id}/catalog`)).body?.products[0].variants[0]
      .id as string;
    const zone = (await admin.call('POST', `/staff/gbs/${gb.id}/zones`, { name: 'España', priceCents: 500 }))
      .body?.zone.id as string;
    await createAccount(t, 'ana@example.com');

    const made = await admin.call('POST', `/staff/gbs/${gb.id}/orders`, {
      email: 'ana@example.com',
      items: [{ variantId, quantity: 2 }],
      zoneId: zone,
    });
    expect(made.status).toBe(201);
    const orderId = made.body?.order.id as string;

    const ana = await signedIn(t, 'ana@example.com');
    expect((await ana.call('GET', '/inbox')).body?.messages[0].title).toBe(
      `Diciembre: te han preparado el pedido #${made.body?.order.number}`,
    );
    const order = (await ana.call('GET', `/orders/${orderId}`)).body?.order;
    expect(order).toMatchObject({ status: 'awaiting_payment', totalCents: 2300, needsAddress: true });

    const address = await ana.call('POST', '/addresses', {
      name: 'Ana Pruebas',
      line1: 'Calle Mayor 1',
      postcode: '28013',
      city: 'Madrid',
      country: 'España',
      phone: '+34600111222',
    });
    const set = await ana.call('PUT', `/orders/${orderId}/address`, { addressId: address.body?.id });
    expect(set.body?.order).toMatchObject({ needsAddress: false, address: { city: 'Madrid' } });

    // Stock was taken: only one unit left.
    const tooMany = await admin.call('POST', `/staff/gbs/${gb.id}/orders`, {
      email: 'ana@example.com',
      items: [{ variantId, quantity: 2 }],
    });
    expect(tooMany.status).toBe(409);
    expect(
      (
        await admin.call('POST', `/staff/gbs/${gb.id}/orders`, {
          email: 'nadie@example.com',
          items: [{ variantId, quantity: 1 }],
        })
      ).status,
    ).toBe(404);
  });
});
