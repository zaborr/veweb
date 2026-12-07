import { emailOutbox, platformSettings } from '@veweb/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createAccount, signedIn } from '../test/accounts';
import { TEST_DATABASE_URL, useTestApi } from '../test/helpers';

describe.skipIf(!TEST_DATABASE_URL)('inbox, broadcasts and site', () => {
  const t = useTestApi();
  const db = t.deps.db;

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
        name: 'Transferencia',
        instructions: 'Paga así.',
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

  it('puts the details in the inbox and a neutral email in the outbox', async () => {
    const { admin, ana, order, method } = await setup();
    const payment = await ana.call('POST', `/orders/${order.id}/payments`, { methodId: method });
    await admin.call('POST', `/staff/payments/${payment.body?.payment.id}/accept`, {});
    const inbox = await ana.call('GET', '/inbox');
    expect(inbox.body).toMatchObject({
      unread: 1,
      messages: [
        { title: `Pago confirmado del pedido #${order.number}`, link: `/pedidos/${order.id}`, read: false },
      ],
    });
    // (The staff got their own notice when the payment method was added.)
    const emails = (await db.select().from(emailOutbox)).filter((e) => e.toEmail === 'ana@example.com');
    expect(emails.map((e) => [e.template, e.params])).toEqual([['news', {}]]);
    await ana.call('POST', '/inbox/read');
    expect((await ana.call('GET', '/inbox')).body?.unread).toBe(0);
  });

  it('lists the buyers, shows one, and writes to them alone', async () => {
    const { admin, gb, ana, order } = await setup();
    const list = await admin.call('GET', `/staff/gbs/${gb.id}/buyers`);
    expect(list.body?.buyers).toEqual([
      expect.objectContaining({
        email: 'ana@example.com',
        orders: 1,
        units: 1,
        dueCents: 1000,
        paidCents: 0,
      }),
    ]);
    const accountId = list.body?.buyers[0].accountId as string;
    const one = await admin.call('GET', `/staff/gbs/${gb.id}/buyers/${accountId}`);
    expect(one.body?.orders).toEqual([
      expect.objectContaining({ number: order.number, status: 'awaiting_payment' }),
    ]);
    const sent = await admin.call('POST', `/staff/gbs/${gb.id}/buyers/${accountId}/message`, {
      title: 'Tu pedido',
      body: '¿Te falta algo?',
    });
    expect(sent.status).toBe(204);
    expect((await ana.call('GET', '/inbox')).body?.messages[0]).toMatchObject({
      title: 'Diciembre: Tu pedido',
      body: '¿Te falta algo?',
    });
    // Someone with nothing in the GB is not a buyer to write to.
    const other = await createAccount(t, 'luis@example.com');
    expect((await admin.call('GET', `/staff/gbs/${gb.id}/buyers/${other.id}`)).status).toBe(404);
  });

  it('sends no email to someone who turned notices off, but keeps the inbox', async () => {
    const { admin, gb, ana } = await setup();
    await ana.call('PATCH', '/account', { emailNotifications: false });
    const res = await admin.call('POST', `/staff/gbs/${gb.id}/broadcasts`, {
      title: 'Llegó el material',
      body: 'Empezamos a enviar la semana que viene.',
      audience: 'buyers',
    });
    expect(res.body?.broadcast.recipients).toBe(1);
    expect((await ana.call('GET', '/inbox')).body?.messages[0]).toMatchObject({
      title: 'Diciembre: Llegó el material',
      body: 'Empezamos a enviar la semana que viene.',
    });
    const toAna = (await db.select().from(emailOutbox)).filter((e) => e.toEmail === 'ana@example.com');
    expect(toAna).toHaveLength(0);
  });

  it('sends a broadcast to paid buyers only when asked', async () => {
    const { admin, gb } = await setup();
    const res = await admin.call('POST', `/staff/gbs/${gb.id}/broadcasts`, {
      title: 'Aviso',
      body: 'Solo para quien ha pagado.',
      audience: 'paid',
    });
    expect(res.body?.error.code).toBe('no_recipients');
  });

  it('shows the banner to everyone', async () => {
    await db
      .update(platformSettings)
      .set({ banner: 'Mantenimiento el domingo' })
      .where(eq(platformSettings.id, 1));
    const res = await t.browser().call('GET', '/site');
    expect(res.body).toEqual({ name: 'veweb', banner: 'Mantenimiento el domingo' });
  });
});
