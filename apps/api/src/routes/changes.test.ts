import { describe, expect, it } from 'vitest';
import { createAccount, signedIn } from '../test/accounts';
import { TEST_DATABASE_URL, useTestApi } from '../test/helpers';

describe.skipIf(!TEST_DATABASE_URL)('order changes', () => {
  const t = useTestApi();

  async function setup() {
    await createAccount(t, 'sara@example.com', { superadmin: true });
    const admin = await signedIn(t, 'sara@example.com', true);
    const gb = (await admin.call('POST', '/admin/gbs', { name: 'Diciembre' })).body?.gb as { id: string };
    await admin.call('POST', `/staff/gbs/${gb.id}/products`, {
      name: 'Producto A',
      variants: [
        { name: 'Grande', priceCents: 1000, stock: 5 },
        { name: 'Pequeño', priceCents: 400 },
      ],
    });
    const variants = (await admin.call('GET', `/staff/gbs/${gb.id}/catalog`)).body?.products[0].variants as {
      id: string;
      name: string;
    }[];
    const big = variants.find((v) => v.name === 'Grande')!.id;
    const small = variants.find((v) => v.name === 'Pequeño')!.id;
    const method = (
      await admin.call('POST', `/staff/gbs/${gb.id}/methods`, {
        kind: 'manual',
        name: 'Bizum',
        instructions: 'Así.',
      })
    ).body?.method.id as string;
    await admin.call('POST', `/staff/gbs/${gb.id}/status`, { action: 'open' });
    await createAccount(t, 'ana@example.com');
    const ana = await signedIn(t, 'ana@example.com');
    await ana.call('PUT', `/gbs/diciembre/cart/${big}`, { quantity: 1 });
    const order = (await ana.call('POST', '/gbs/diciembre/orders', {})).body?.order as { id: string };
    const payment = await ana.call('POST', `/orders/${order.id}/payments`, { methodId: method });
    await admin.call('POST', `/staff/payments/${payment.body?.payment.id}/accept`, {});
    return { admin, gb, ana, order, big, small };
  }

  it('asks for a change, which an admin approves: new lines, stock and total, the difference to pay', async () => {
    const { admin, gb, ana, order, big, small } = await setup();
    const asked = await ana.call('POST', `/orders/${order.id}/change`, {
      items: [
        { variantId: big, quantity: 2 },
        { variantId: small, quantity: 1 },
      ],
    });
    expect(asked.status).toBe(200);
    expect(asked.body?.order.change).toMatchObject({ totalCents: 2400 });

    expect(
      (await admin.call('POST', `/staff/gbs/${gb.id}/orders/${order.id}/change/approve`, {})).status,
    ).toBe(204);
    const after = (await ana.call('GET', `/orders/${order.id}`)).body?.order;
    expect(after).toMatchObject({
      change: null,
      totalCents: 2400,
      paidCents: 1000,
      status: 'awaiting_payment',
    });
    expect(after.items.map((i: { quantity: number }) => i.quantity).sort()).toEqual([1, 2]);
    const catalog = (await admin.call('GET', `/staff/gbs/${gb.id}/catalog`)).body?.products[0].variants;
    expect(catalog.find((v: { id: string }) => v.id === big).stock).toBe(3);
  });

  it('lets the admin reject it, telling the customer why', async () => {
    const { admin, gb, ana, order, small } = await setup();
    await ana.call('POST', `/orders/${order.id}/change`, { items: [{ variantId: small, quantity: 1 }] });
    expect(
      (
        await admin.call('POST', `/staff/gbs/${gb.id}/orders/${order.id}/change/reject`, {
          note: 'Ya está pedido',
        })
      ).status,
    ).toBe(204);
    expect((await ana.call('GET', `/orders/${order.id}`)).body?.order).toMatchObject({
      change: null,
      totalCents: 1000,
    });
    expect((await ana.call('GET', '/inbox')).body?.messages[0]).toMatchObject({ body: 'Ya está pedido' });
  });
});
