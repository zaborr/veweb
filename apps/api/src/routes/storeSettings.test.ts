import { describe, expect, it } from 'vitest';
import { createAccount, signedIn } from '../test/accounts';
import { TEST_DATABASE_URL, useTestApi } from '../test/helpers';

describe.skipIf(!TEST_DATABASE_URL)('handling fee, extra questions and deleting GBs', () => {
  const t = useTestApi();

  async function setup() {
    await createAccount(t, 'sara@example.com', { superadmin: true });
    const admin = await signedIn(t, 'sara@example.com', true);
    const gb = (await admin.call('POST', '/admin/gbs', { name: 'Diciembre' })).body?.gb as { id: string };
    await admin.call('POST', `/staff/gbs/${gb.id}/products`, {
      name: 'Producto A',
      variants: [{ name: 'V', priceCents: 1000 }],
    });
    const variantId = (await admin.call('GET', `/staff/gbs/${gb.id}/catalog`)).body?.products[0].variants[0]
      .id;
    await createAccount(t, 'ana@example.com');
    const ana = await signedIn(t, 'ana@example.com');
    return { admin, gb, ana, variantId };
  }

  it('adds the fee to every order and asks the extra questions', async () => {
    const { admin, gb, ana, variantId } = await setup();
    expect(
      (
        await admin.call('PATCH', `/staff/gbs/${gb.id}`, {
          orderFeeCents: 150,
          checkoutFields: [
            { label: 'Usuario del foro', required: true },
            { label: 'Notas', required: false },
          ],
        })
      ).status,
    ).toBe(200);
    await admin.call('POST', `/staff/gbs/${gb.id}/status`, { action: 'open' });
    await ana.call('PUT', `/gbs/diciembre/cart/${variantId}`, { quantity: 1 });
    const cart = (await ana.call('GET', '/gbs/diciembre/cart')).body?.cart;
    expect(cart).toMatchObject({
      orderFeeCents: 150,
      checkoutFields: [{ label: 'Usuario del foro' }, { label: 'Notas' }],
    });

    const missing = await ana.call('POST', '/gbs/diciembre/orders', {});
    expect(missing.body?.error).toMatchObject({
      code: 'extra_required',
      message: 'Rellena «Usuario del foro».',
    });
    const placed = await ana.call('POST', '/gbs/diciembre/orders', { extra: ['ana_gb'] });
    expect(placed.body?.order).toMatchObject({
      totalCents: 1150,
      extraFields: [
        { label: 'Usuario del foro', value: 'ana_gb' },
        { label: 'Notas', value: '' },
      ],
    });
    expect(placed.body?.order.items.map((i: { productName: string }) => i.productName)).toContain(
      'Gastos de gestión',
    );

    // With an order, the GB is not deleted.
    const del = await admin.call('DELETE', `/staff/gbs/${gb.id}`, { confirm: 'Diciembre' });
    expect(del.body?.error.code).toBe('has_orders');
  });

  it('deletes a GB without orders when its name is typed', async () => {
    const { admin, gb } = await setup();
    expect((await admin.call('DELETE', `/staff/gbs/${gb.id}`, { confirm: 'diciembre' })).status).toBe(400);
    expect((await admin.call('DELETE', `/staff/gbs/${gb.id}`, { confirm: 'Diciembre' })).status).toBe(204);
    expect((await admin.call('GET', `/staff/gbs/${gb.id}`)).status).toBe(404);
  });
});
