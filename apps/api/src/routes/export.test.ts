import { describe, expect, it } from 'vitest';
import { createAccount, signedIn } from '../test/accounts';
import { TEST_DATABASE_URL, useTestApi } from '../test/helpers';

describe.skipIf(!TEST_DATABASE_URL)('orders export', () => {
  const t = useTestApi();

  async function setup() {
    await createAccount(t, 'sara@example.com', { superadmin: true });
    const admin = await signedIn(t, 'sara@example.com', true);
    const gb = (await admin.call('POST', '/admin/gbs', { name: 'Diciembre' })).body?.gb as { id: string };
    await admin.call('POST', `/staff/gbs/${gb.id}/products`, {
      name: '=Producto A',
      variants: [{ name: 'Grande', priceCents: 1000 }],
    });
    const variantId = (await admin.call('GET', `/staff/gbs/${gb.id}/catalog`)).body?.products[0].variants[0]
      .id;
    await admin.call('POST', `/staff/gbs/${gb.id}/status`, { action: 'open' });
    await createAccount(t, 'ana@example.com');
    const ana = await signedIn(t, 'ana@example.com');
    await ana.call('PUT', `/gbs/diciembre/cart/${variantId}`, { quantity: 2 });
    const order = (await ana.call('POST', '/gbs/diciembre/orders', {})).body?.order as { number: number };
    return { admin, gb, ana, order };
  }

  it('gives the orders as text to paste into a spreadsheet', async () => {
    const { admin, gb, order } = await setup();
    const res = await t.app.request(`/staff/gbs/${gb.id}/export?formato=tsv&que=todos&idioma=en`, {
      headers: { cookie: admin.cookie },
    });
    expect(res.status).toBe(200);
    const lines = (await res.text()).split('\n');
    expect(lines[0]?.split('\t').slice(0, 4)).toEqual(['Order', 'Date', 'Status', 'Email']);
    const row = lines[1]?.split('\t') ?? [];
    expect(row[0]).toBe(String(order.number));
    expect(row[3]).toBe('ana@example.com');
    expect(row).toContain('2 × =Producto A (Grande)');
    expect(lines).toHaveLength(2);
  });

  it('gives an Excel file, and nothing to customers', async () => {
    const { admin, gb, ana } = await setup();
    const res = await t.app.request(`/staff/gbs/${gb.id}/export?formato=xlsx`, {
      headers: { cookie: admin.cookie },
    });
    expect(res.headers.get('content-disposition')).toMatch(/attachment; filename="diciembre-todos-/);
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([bytes[0], bytes[1]]).toEqual([0x50, 0x4b]);
    const refused = await t.app.request(`/staff/gbs/${gb.id}/export`, { headers: { cookie: ana.cookie } });
    expect(refused.status).toBe(403);
  });

  it('leaves out what is not in the scope', async () => {
    const { admin, gb } = await setup();
    const res = await t.app.request(`/staff/gbs/${gb.id}/export?formato=tsv&que=por-enviar`, {
      headers: { cookie: admin.cookie },
    });
    expect((await res.text()).split('\n')).toHaveLength(1);
  });
});
