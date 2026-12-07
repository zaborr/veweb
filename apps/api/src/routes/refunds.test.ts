import { describe, expect, it } from 'vitest';
import { createAccount, signedIn } from '../test/accounts';
import { TEST_DATABASE_URL, useTestApi } from '../test/helpers';

describe.skipIf(!TEST_DATABASE_URL)('refunds', () => {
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
    await ana.call('PUT', `/gbs/diciembre/cart/${variantId}`, { quantity: 1 });
    const order = (await ana.call('POST', '/gbs/diciembre/orders', {})).body?.order as {
      id: string;
      number: number;
    };
    return { admin, gb, ana, order, method };
  }

  it('lists what was paid too much, marks it returned and tells the customer', async () => {
    const { admin, gb, ana, order, method } = await setup();
    const payment = await ana.call('POST', `/orders/${order.id}/payments`, { methodId: method });
    await admin.call('POST', `/staff/payments/${payment.body?.payment.id}/accept`, { amountCents: 1500 });

    const list = await admin.call('GET', `/staff/gbs/${gb.id}/refunds`);
    expect(list.body?.refunds).toEqual([
      expect.objectContaining({ number: order.number, reason: 'overpaid', owedCents: 500 }),
    ]);
    expect((await admin.call('GET', `/staff/gbs/${gb.id}/summary`)).body?.toRefund).toBe(1);

    expect((await admin.call('POST', `/staff/gbs/${gb.id}/orders/${order.id}/refund`, {})).status).toBe(204);
    expect((await admin.call('GET', `/staff/gbs/${gb.id}/refunds`)).body?.refunds).toEqual([]);
    expect((await ana.call('GET', `/orders/${order.id}`)).body?.order.refundedCents).toBe(500);
    const inbox = await ana.call('GET', '/inbox');
    expect(inbox.body?.messages[0].title).toBe(`Te hemos devuelto 5,00 USD del pedido #${order.number}`);

    // Nothing left: a second time is refused.
    expect((await admin.call('POST', `/staff/gbs/${gb.id}/orders/${order.id}/refund`, {})).status).toBe(409);
  });

  it('deletes a cancelled order only when no money is left in it', async () => {
    const { admin, gb, ana, order } = await setup();
    const del = () => admin.call('DELETE', `/staff/gbs/${gb.id}/orders/${order.id}`);
    expect((await del()).status).toBe(409);
    await ana.call('POST', `/orders/${order.id}/cancel`, {});
    expect((await del()).status).toBe(204);
    expect((await ana.call('GET', `/orders/${order.id}`)).status).toBe(404);
  });

  it('checks a crypto payment again only when it needs it', async () => {
    const { admin, ana, order } = await setup();
    const manual = await ana.call('POST', `/orders/${order.id}/payments`, {
      methodId: (await ana.call('GET', `/orders/${order.id}`)).body?.order.paymentMethods[0].id,
    });
    expect((await admin.call('POST', `/staff/payments/${manual.body?.payment.id}/recheck`, {})).status).toBe(
      409,
    );
  });
});
