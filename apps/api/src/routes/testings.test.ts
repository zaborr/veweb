import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emailOutbox } from '@veweb/db';
import { drawWinner } from '@veweb/domain';
import { describe, expect, it } from 'vitest';
import { createAccount, signedIn } from '../test/accounts';
import { PUBLIC_URL, TEST_DATABASE_URL, useTestApi } from '../test/helpers';

const BLOCK = '00000000000000000002a7c4c1e48d76c5a37902165a270156b7a8d72728a054';
const PDF = new TextEncoder().encode('%PDF-1.4\n%fake report\n');

describe.skipIf(!TEST_DATABASE_URL)('testings', () => {
  const t = useTestApi({ UPLOADS_DIR: mkdtempSync(join(tmpdir(), 'veweb-reports-')) });

  async function setup(feeMode: 'optional' | 'mandatory' = 'optional') {
    await createAccount(t, 'sara@example.com', { superadmin: true });
    const admin = await signedIn(t, 'sara@example.com', true);
    const gb = (await admin.call('POST', '/admin/gbs', { name: 'Diciembre' })).body?.gb as { id: string };
    const productId = (
      await admin.call('POST', `/staff/gbs/${gb.id}/products`, {
        name: 'Producto A',
        variants: [{ name: '10 mg', priceCents: 4500 }],
      })
    ).body?.id as string;
    const variantId = (await admin.call('GET', `/staff/gbs/${gb.id}/catalog`)).body?.products[0].variants[0]
      .id;
    const method = (
      await admin.call('POST', `/staff/gbs/${gb.id}/methods`, {
        kind: 'manual',
        name: 'Transferencia',
        instructions: 'Paga así.',
      })
    ).body?.method.id as string;
    const testing = (
      await admin.call('POST', `/staff/gbs/${gb.id}/testings`, {
        title: 'Testing de Producto A',
        labName: 'Lab X',
        productId,
        feeCents: 1000,
        feeMode,
        tiers: [
          { name: 'Pureza', costCents: 2000 },
          { name: 'Metales', costCents: 3000 },
        ],
      })
    ).body?.testing as { id: string };
    await admin.call('POST', `/staff/gbs/${gb.id}/status`, { action: 'open' });
    return { admin, gb, testing, method, variantId };
  }

  async function participant(
    email: string,
    ctx: Awaited<ReturnType<typeof setup>>,
    volunteer = false,
    extraCents = 0,
  ) {
    await createAccount(t, email);
    const browser = await signedIn(t, email);
    const joined = await browser.call('POST', `/gbs/diciembre/testings/${ctx.testing.id}/join`, {
      extraCents,
      volunteer,
    });
    expect(joined.status).toBe(201);
    const orderId = joined.body?.order.id as string;
    const payment = await browser.call('POST', `/orders/${orderId}/payments`, { methodId: ctx.method });
    await ctx.admin.call('POST', `/staff/payments/${payment.body?.payment.id}/accept`, {});
    return { browser, orderId };
  }

  it('fills the pot with paid parts and counts the tiers covered', async () => {
    const ctx = await setup();
    await createAccount(t, 'ana@example.com');
    const ana = await signedIn(t, 'ana@example.com');
    const joined = await ana.call('POST', `/gbs/diciembre/testings/${ctx.testing.id}/join`, {
      extraCents: 1500,
      volunteer: true,
    });
    expect(joined.body?.order).toMatchObject({
      totalCents: 2500,
      items: [{ productName: 'Testing de laboratorio' }],
    });
    let list = await ana.call('GET', '/gbs/diciembre/testings');
    expect(list.body?.testings[0]).toMatchObject({
      potCents: 0,
      covered: 0,
      mine: { paid: false, volunteer: true },
    });
    expect((await ana.call('POST', `/gbs/diciembre/testings/${ctx.testing.id}/join`, {})).status).toBe(409);

    const payment = await ana.call('POST', `/orders/${joined.body?.order.id}/payments`, {
      methodId: ctx.method,
    });
    await ctx.admin.call('POST', `/staff/payments/${payment.body?.payment.id}/accept`, {});
    list = await ana.call('GET', '/gbs/diciembre/testings');
    expect(list.body?.testings[0]).toMatchObject({
      potCents: 2500,
      covered: 1,
      missingCents: 2500,
      mine: { paid: true },
    });
  });

  it('adds a mandatory testing fee to the first order of its product', async () => {
    const ctx = await setup('mandatory');
    await createAccount(t, 'ana@example.com');
    const ana = await signedIn(t, 'ana@example.com');
    await ana.call('PUT', `/gbs/diciembre/cart/${ctx.variantId}`, { quantity: 1 });
    const cart = await ana.call('GET', '/gbs/diciembre/cart');
    expect(cart.body?.cart.testingFees).toEqual([
      { id: ctx.testing.id, title: 'Testing de Producto A', feeCents: 1000 },
    ]);
    const first = await ana.call('POST', '/gbs/diciembre/orders', {});
    expect(first.body?.order).toMatchObject({ itemsCents: 5500, totalCents: 5500 });
    expect(first.body?.order.items.map((i: { productName: string }) => i.productName)).toEqual([
      'Producto A',
      'Testing de laboratorio',
    ]);
    await ana.call('PUT', `/gbs/diciembre/cart/${ctx.variantId}`, { quantity: 1 });
    expect((await ana.call('POST', '/gbs/diciembre/orders', {})).body?.order.totalCents).toBe(4500);
  });

  it('charges a mandatory fee again when the order that had it was cancelled', async () => {
    const ctx = await setup('mandatory');
    await createAccount(t, 'ana@example.com');
    const ana = await signedIn(t, 'ana@example.com');
    await ana.call('PUT', `/gbs/diciembre/cart/${ctx.variantId}`, { quantity: 1 });
    const first = (await ana.call('POST', '/gbs/diciembre/orders', {})).body?.order.id;
    await ana.call('POST', `/orders/${first}/cancel`, {});
    await ana.call('PUT', `/gbs/diciembre/cart/${ctx.variantId}`, { quantity: 1 });
    expect((await ana.call('POST', '/gbs/diciembre/orders', {})).body?.order.totalCents).toBe(5500);
  });

  it('lets someone join again after their part was cancelled unpaid', async () => {
    const ctx = await setup();
    await createAccount(t, 'luis@example.com');
    const luis = await signedIn(t, 'luis@example.com');
    const join = () =>
      luis.call('POST', `/gbs/diciembre/testings/${ctx.testing.id}/join`, {
        extraCents: 0,
        volunteer: false,
      });
    const first = await join();
    expect((await join()).body?.error.code).toBe('already_in');
    await luis.call('POST', `/orders/${first.body?.order.id}/cancel`, {});
    expect((await join()).status).toBe(201);
  });

  it('draws the donor with the block hash, once, among paid volunteers', async () => {
    const ctx = await setup();
    await participant('uno@example.com', ctx, true);
    await participant('dos@example.com', ctx, true);
    await participant('tres@example.com', ctx, false);
    const res = await ctx.admin.call('POST', `/staff/gbs/${ctx.gb.id}/testings/${ctx.testing.id}/draw`, {
      blockHash: BLOCK,
    });
    expect(res.status).toBe(200);
    const draw = res.body?.draw as { candidates: string[]; winner: string };
    expect(draw.candidates).toHaveLength(2);
    expect(draw.winner).toBe(drawWinner(BLOCK, draw.candidates));
    expect(
      (
        await ctx.admin.call('POST', `/staff/gbs/${ctx.gb.id}/testings/${ctx.testing.id}/draw`, {
          blockHash: BLOCK,
        })
      ).status,
    ).toBe(409);
    const staff = await ctx.admin.call('GET', `/staff/gbs/${ctx.gb.id}/testings/${ctx.testing.id}`);
    expect(staff.body?.testing.entries.filter((e: { winner: boolean }) => e.winner)).toHaveLength(1);
  });

  it('shares the report with paid participants only and tells them', async () => {
    const ctx = await setup();
    const { browser: ana } = await participant('ana@example.com', ctx);
    await createAccount(t, 'luis@example.com');
    const luis = await signedIn(t, 'luis@example.com');
    await t.deps.db.delete(emailOutbox);

    const form = new FormData();
    form.append('file', new Blob([PDF]), 'informe.pdf');
    const upload = await t.app.request(`/staff/gbs/${ctx.gb.id}/testings/${ctx.testing.id}/reports`, {
      method: 'POST',
      headers: { 'x-veweb': '1', origin: PUBLIC_URL, cookie: ctx.admin.cookie },
      body: form,
    });
    expect(upload.status).toBe(201);
    const { fileId } = (await upload.json()) as { fileId: string };

    const list = await ana.call('GET', '/gbs/diciembre/testings');
    expect(list.body?.testings[0]).toMatchObject({ status: 'reported', reports: [{ fileId }] });
    const download = await t.app.request(`/reports/${fileId}`, { headers: { cookie: ana.cookie } });
    expect(download.status).toBe(200);
    expect(download.headers.get('content-type')).toBe('application/pdf');
    expect((await t.app.request(`/reports/${fileId}`, { headers: { cookie: luis.cookie } })).status).toBe(
      404,
    );
    expect((await luis.call('GET', '/gbs/diciembre/testings')).body?.testings[0].reports).toEqual([]);
    expect((await t.deps.db.select().from(emailOutbox)).map((e) => [e.toEmail, e.template])).toEqual([
      ['ana@example.com', 'news'],
    ]);
  });

  it('takes extra contributions from participants, and reminds them', async () => {
    const ctx = await setup();
    const ana = await participant('ana@example.com', ctx);
    const topUp = await ana.browser.call('POST', `/gbs/diciembre/testings/${ctx.testing.id}/topup`, {
      amountCents: 500,
    });
    expect(topUp.status).toBe(201);
    const payment = await ana.browser.call('POST', `/orders/${topUp.body?.order.id}/payments`, {
      methodId: ctx.method,
    });
    await ctx.admin.call('POST', `/staff/payments/${payment.body?.payment.id}/accept`, {});
    const mine = (await ana.browser.call('GET', '/gbs/diciembre/testings')).body?.testings[0];
    expect(mine).toMatchObject({ potCents: 1500, mine: { paid: true, topUpCents: 500 } });

    await createAccount(t, 'luis@example.com');
    const luis = await signedIn(t, 'luis@example.com');
    expect(
      (await luis.call('POST', `/gbs/diciembre/testings/${ctx.testing.id}/topup`, { amountCents: 500 })).body
        ?.error.code,
    ).toBe('not_in');

    const sent = await ctx.admin.call('POST', `/staff/gbs/${ctx.gb.id}/testings/${ctx.testing.id}/remind`, {
      who: 'participants',
    });
    expect(sent.body?.sent).toBe(1);
  });

  it('cancels a testing: paid parts are owed back, unpaid ones cancelled', async () => {
    const ctx = await setup();
    const ana = await participant('ana@example.com', ctx);
    await createAccount(t, 'luis@example.com');
    const luis = await signedIn(t, 'luis@example.com');
    const unpaid = await luis.call('POST', `/gbs/diciembre/testings/${ctx.testing.id}/join`, {});
    expect(
      (
        await ctx.admin.call('POST', `/staff/gbs/${ctx.gb.id}/testings/${ctx.testing.id}/cancel`, {
          reason: 'No llega',
        })
      ).status,
    ).toBe(204);
    expect((await luis.call('GET', `/orders/${unpaid.body?.order.id}`)).body?.order.status).toBe('cancelled');
    const refunds = (await ctx.admin.call('GET', `/staff/gbs/${ctx.gb.id}/refunds`)).body?.refunds;
    expect(refunds).toEqual([expect.objectContaining({ reason: 'cancelled', owedCents: 1000 })]);
    expect((await ana.browser.call('GET', '/inbox')).body?.messages[0].body).toBe('No llega');
  });

  it('keeps labs with their tests and prices for the next testing', async () => {
    const ctx = await setup();
    const saved = await ctx.admin.call('POST', '/staff/labs', {
      name: 'Lab X',
      tests: [{ name: 'Pureza', costCents: 2000 }],
    });
    expect(saved.status).toBe(201);
    expect((await ctx.admin.call('GET', '/staff/labs')).body?.labs).toEqual([
      { id: saved.body?.lab.id, name: 'Lab X', tests: [{ name: 'Pureza', costCents: 2000 }] },
    ]);
    expect((await ctx.admin.call('POST', '/staff/labs', { name: 'Vacío', tests: [] })).status).toBe(400);
  });

  it('shows English texts in other languages, and lists reports for superadmins', async () => {
    const ctx = await setup();
    await ctx.admin.call('PATCH', `/staff/gbs/${ctx.gb.id}/testings/${ctx.testing.id}`, {
      titleEn: 'Product A testing',
    });
    await createAccount(t, 'ana@example.com');
    const ana = await signedIn(t, 'ana@example.com');
    const list = (await ana.call('GET', '/gbs/diciembre/testings', undefined, { 'x-lang': 'it' })).body
      ?.testings;
    expect(list[0].title).toBe('Product A testing');
    expect((await ana.call('GET', '/gbs/diciembre/testings')).body?.testings[0].title).toBe(
      'Testing de Producto A',
    );
    expect((await ctx.admin.call('GET', '/admin/reports')).body?.reports).toEqual([]);
  });
});
