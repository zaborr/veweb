import { emailOutbox, usedTxHashes } from '@veweb/db';
import { describe, expect, it } from 'vitest';
import { createAccount, signedIn } from '../test/accounts';
import { TEST_DATABASE_URL, useTestApi } from '../test/helpers';

const WALLET = '0x1111111111111111111111111111111111111111';
const HASH = `0x${'ab'.repeat(32)}`;

describe.skipIf(!TEST_DATABASE_URL)('payments', () => {
  const t = useTestApi();
  const db = t.deps.db;

  async function setup() {
    await createAccount(t, 'sara@example.com', { superadmin: true });
    const admin = await signedIn(t, 'sara@example.com', true);
    const gb = (await admin.call('POST', '/admin/gbs', { name: 'Diciembre' })).body?.gb as { id: string };
    await admin.call('POST', `/staff/gbs/${gb.id}/products`, {
      name: 'Producto A',
      variants: [{ name: '10 mg', priceCents: 4500, stock: null }],
    });
    const variantId = (await admin.call('GET', `/staff/gbs/${gb.id}/catalog`)).body?.products[0].variants[0]
      .id;
    const crypto = (
      await admin.call('POST', `/staff/gbs/${gb.id}/methods`, {
        kind: 'crypto',
        chain: 'base',
        token: 'USDC',
        address: WALLET,
      })
    ).body?.method.id as string;
    const manual = (
      await admin.call('POST', `/staff/gbs/${gb.id}/methods`, {
        kind: 'manual',
        name: 'Transferencia',
        instructions: 'Envía el importe a la cuenta que te dé el organizador.',
      })
    ).body?.method.id as string;
    await admin.call('POST', `/staff/gbs/${gb.id}/status`, { action: 'open' });
    await createAccount(t, 'ana@example.com');
    const ana = await signedIn(t, 'ana@example.com');
    const order = async () => {
      await ana.call('PUT', `/gbs/diciembre/cart/${variantId}`, { quantity: 1 });
      return (await ana.call('POST', '/gbs/diciembre/orders', {})).body?.order.id as string;
    };
    return { admin, gb, ana, crypto, manual, order };
  }

  it('reserves a hash in its canonical spelling, so a change of letter case cannot pay twice', async () => {
    const { ana, crypto, order } = await setup();
    const first = await order();
    const res = await ana.call('POST', `/orders/${first}/payments`, {
      methodId: crypto,
      txHash: `  ${HASH.toUpperCase().replace('0X', '0x')} `,
    });
    expect(res.status).toBe(201);
    expect((await ana.call('GET', `/orders/${first}`)).body?.order.status).toBe('payment_review');
    expect(await db.select().from(usedTxHashes)).toMatchObject([{ chain: 'base', hash: HASH }]);

    const second = await order();
    const again = await ana.call('POST', `/orders/${second}/payments`, { methodId: crypto, txHash: HASH });
    expect(again.status).toBe(409);
    expect(again.body?.error.code).toBe('tx_used');
  });

  it('explains a code that is not a hash', async () => {
    const { ana, crypto, order } = await setup();
    const res = await ana.call('POST', `/orders/${await order()}/payments`, {
      methodId: crypto,
      txHash: '12345',
    });
    expect(res.body?.error.fields.txHash).toMatch(/empieza por 0x/);
  });

  it('lets an admin accept a payment, marks the order paid and tells the customer', async () => {
    const { admin, gb, ana, crypto, order } = await setup();
    const id = await order();
    await ana.call('POST', `/orders/${id}/payments`, { methodId: crypto, txHash: HASH });
    const review = await admin.call('GET', `/staff/gbs/${gb.id}/payments`);
    expect(review.body?.payments).toHaveLength(1);
    expect(review.body?.payments[0]).toMatchObject({
      check: 'pending',
      expectedCents: 4500,
      explorerUrl: `https://basescan.org/tx/${HASH}`,
      order: { email: 'ana@example.com' },
    });
    const summary = await admin.call('GET', `/staff/gbs/${gb.id}/summary`);
    expect(summary.body).toMatchObject({ paymentsToReview: 1, orderedCents: 4500, paidCents: 0 });

    expect(
      (await admin.call('POST', `/staff/payments/${review.body?.payments[0].id}/accept`, {})).status,
    ).toBe(204);
    const after = (await ana.call('GET', `/orders/${id}`)).body?.order;
    expect(after).toMatchObject({ status: 'paid', paidCents: 4500 });
    const emails = (await db.select().from(emailOutbox)).filter((e) => e.toEmail === 'ana@example.com');
    expect(emails.map((e) => [e.toEmail, e.template, e.params])).toEqual([['ana@example.com', 'news', {}]]);

    expect(
      (await admin.call('POST', `/staff/gbs/${gb.id}/orders/${id}/ship`, { tracking: 'PK123' })).status,
    ).toBe(204);
    expect((await ana.call('GET', `/orders/${id}`)).body?.order).toMatchObject({
      status: 'shipped',
      tracking: 'PK123',
      trackingUrl: 'https://t.17track.net/en#nums=PK123',
    });
    // The carrier and number can be corrected after shipping.
    expect(
      (
        await admin.call('PUT', `/staff/gbs/${gb.id}/orders/${id}/tracking`, {
          carrier: 'Correos',
          tracking: 'PQ9',
        })
      ).status,
    ).toBe(204);
    expect((await ana.call('GET', `/orders/${id}`)).body?.order).toMatchObject({
      carrier: 'Correos',
      tracking: 'PQ9',
      trackingUrl: expect.stringContaining('correos.es'),
    });
  });

  it('counts a partial payment and asks for the rest', async () => {
    const { admin, ana, manual, order } = await setup();
    const id = await order();
    const payment = await ana.call('POST', `/orders/${id}/payments`, {
      methodId: manual,
      reference: 'Transferencia de Ana',
    });
    expect(payment.body?.payment.check).toBe('manual');
    await admin.call('POST', `/staff/payments/${payment.body?.payment.id}/accept`, { amountCents: 4000 });
    expect((await ana.call('GET', `/orders/${id}`)).body?.order).toMatchObject({
      status: 'awaiting_payment',
      paidCents: 4000,
    });
  });

  it('frees the hash of a rejected payment so a corrected one can be sent', async () => {
    const { admin, ana, crypto, order } = await setup();
    const id = await order();
    const payment = await ana.call('POST', `/orders/${id}/payments`, { methodId: crypto, txHash: HASH });
    const rejected = await admin.call('POST', `/staff/payments/${payment.body?.payment.id}/reject`, {
      note: 'Ese hash no llega a nuestra wallet',
    });
    expect(rejected.status).toBe(204);
    expect((await ana.call('GET', `/orders/${id}`)).body?.order.status).toBe('awaiting_payment');
    expect(await db.select().from(usedTxHashes)).toHaveLength(0);
    expect(
      (await ana.call('POST', `/orders/${id}/payments`, { methodId: crypto, txHash: HASH })).status,
    ).toBe(201);
  });

  it('does not let a GB admin act on another GB', async () => {
    const { ana, crypto, order } = await setup();
    const payment = await ana.call('POST', `/orders/${await order()}/payments`, {
      methodId: crypto,
      txHash: HASH,
    });
    await createAccount(t, 'otro@example.com', { totp: true });
    const sara = await signedIn(t, 'sara@example.com', true);
    const other = (await sara.call('POST', '/admin/gbs', { name: 'Otro' })).body?.gb as { id: string };
    await sara.call('POST', `/admin/gbs/${other.id}/admins`, { email: 'otro@example.com' });
    const otro = await signedIn(t, 'otro@example.com', true);
    expect((await otro.call('POST', `/staff/payments/${payment.body?.payment.id}/accept`, {})).status).toBe(
      404,
    );
  });

  it('counts a payment once, even when accepted twice at the same time', async () => {
    const { admin, ana, manual, order } = await setup();
    const id = await order();
    const pay = await ana.call('POST', `/orders/${id}/payments`, { methodId: manual });
    const paymentId = pay.body?.payment.id as string;
    const [a, b] = await Promise.all([
      admin.call('POST', `/staff/payments/${paymentId}/accept`, { amountCents: 2000 }),
      admin.call('POST', `/staff/payments/${paymentId}/accept`, { amountCents: 2000 }),
    ]);
    expect([a.status, b.status].sort()).toEqual([204, 409]);
    const view = (await ana.call('GET', `/orders/${id}`)).body?.order;
    expect(view).toMatchObject({ paidCents: 2000, status: 'awaiting_payment' });
  });

  it('keeps an order under review while another payment waits, after rejecting one', async () => {
    const { admin, gb, ana, manual, order } = await setup();
    const id = await order();
    const first = (await ana.call('POST', `/orders/${id}/payments`, { methodId: manual })).body?.payment.id;
    await ana.call('POST', `/orders/${id}/payments`, { methodId: manual, reference: 'segundo' });
    await admin.call('POST', `/staff/payments/${first}/reject`, { note: 'No lo encuentro' });
    expect((await ana.call('GET', `/orders/${id}`)).body?.order.status).toBe('payment_review');
    // The other one is still in the list to review.
    expect((await admin.call('GET', `/staff/gbs/${gb.id}/payments`)).body?.payments).toHaveLength(1);
  });

  it('takes no payment for a cancelled order', async () => {
    const { admin, gb, ana, manual, order } = await setup();
    const id = await order();
    const paymentId = (await ana.call('POST', `/orders/${id}/payments`, { methodId: manual })).body?.payment
      .id;
    await admin.call('POST', `/staff/payments/${paymentId}/reject`, { note: 'No llegó nada' });
    await ana.call('POST', `/orders/${id}/cancel`, {});
    const late = (await ana.call('POST', `/orders/${id}/payments`, { methodId: manual })).status;
    expect(late).toBe(409);
    expect((await admin.call('GET', `/staff/gbs/${gb.id}/orders/${id}`)).body?.order.status).toBe(
      'cancelled',
    );
  });

  it('makes one order from a cart, even when the button is pressed twice', async () => {
    const { ana } = await setup();
    const variant = (await ana.call('GET', '/gbs/diciembre/catalog')).body?.products[0].variants[0].id;
    await ana.call('PUT', `/gbs/diciembre/cart/${variant}`, { quantity: 1 });
    const [a, b] = await Promise.all([
      ana.call('POST', '/gbs/diciembre/orders', {}),
      ana.call('POST', '/gbs/diciembre/orders', {}),
    ]);
    expect([a.status, b.status].filter((s) => s === 201)).toHaveLength(1);
    expect((await ana.call('GET', '/orders')).body?.orders).toHaveLength(1);
  });
});
