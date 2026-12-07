import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAccount, signedIn } from '../test/accounts';
import { PUBLIC_URL, TEST_DATABASE_URL, useTestApi } from '../test/helpers';

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52,
]);

describe.skipIf(!TEST_DATABASE_URL)('catalogue', () => {
  const t = useTestApi({ UPLOADS_DIR: mkdtempSync(join(tmpdir(), 'veweb-uploads-')) });

  async function setup() {
    await createAccount(t, 'sara@example.com', { superadmin: true });
    const admin = await signedIn(t, 'sara@example.com', true);
    const gb = (await admin.call('POST', '/admin/gbs', { name: 'Diciembre' })).body?.gb as { id: string };
    await createAccount(t, 'ana@example.com');
    const customer = await signedIn(t, 'ana@example.com');
    return { admin, gb, customer };
  }

  const product = (overrides: Record<string, unknown> = {}) => ({
    name: 'Producto A',
    description: 'Descripción corta',
    variants: [
      { name: '10 mg', priceCents: 4500, stock: 200, tiers: [{ minQuantity: 5, unitPriceCents: 4000 }] },
      { name: '5 mg', priceCents: 2800, stock: null, tiers: [] },
    ],
    ...overrides,
  });

  it('reorders products and GBs', async () => {
    const { admin, gb, customer } = await setup();
    const a = (await admin.call('POST', `/staff/gbs/${gb.id}/products`, product({ name: 'A' }))).body
      ?.id as string;
    const b = (await admin.call('POST', `/staff/gbs/${gb.id}/products`, product({ name: 'B' }))).body
      ?.id as string;
    expect((await admin.call('PUT', `/staff/gbs/${gb.id}/products/order`, { ids: [b, a] })).status).toBe(204);
    const catalog = await admin.call('GET', `/staff/gbs/${gb.id}/catalog`);
    expect(catalog.body?.products.map((p: { name: string }) => p.name)).toEqual(['B', 'A']);

    // A new GB shows first; the order can be changed, but only by a superadmin.
    const second = (await admin.call('POST', '/admin/gbs', { name: 'Enero' })).body?.gb as { id: string };
    const listed = await admin.call('GET', '/staff/gbs');
    expect(listed.body?.gbs.map((g: { id: string }) => g.id)).toEqual([second.id, gb.id]);
    expect((await admin.call('PUT', '/admin/gbs/order', { ids: [gb.id, second.id] })).status).toBe(204);
    const after = await admin.call('GET', '/staff/gbs');
    expect(after.body?.gbs.map((g: { id: string }) => g.id)).toEqual([gb.id, second.id]);
    expect((await customer.call('PUT', '/admin/gbs/order', { ids: [second.id, gb.id] })).status).toBe(403);
  });

  it('creates categories and products with versions and quantity discounts', async () => {
    const { admin, gb } = await setup();
    const cat = await admin.call('POST', `/staff/gbs/${gb.id}/categories`, { name: 'Viales' });
    expect(cat.status).toBe(201);
    const created = await admin.call(
      'POST',
      `/staff/gbs/${gb.id}/products`,
      product({ categoryId: cat.body?.category.id }),
    );
    expect(created.status).toBe(201);

    const catalog = await admin.call('GET', `/staff/gbs/${gb.id}/catalog`);
    expect(catalog.body?.categories).toEqual([
      { id: cat.body?.category.id, name: 'Viales', nameEn: null, position: 0 },
    ]);
    expect(catalog.body?.products[0]).toMatchObject({
      name: 'Producto A',
      categoryId: cat.body?.category.id,
      variants: [
        { name: '10 mg', priceCents: 4500, stock: 200, tiers: [{ minQuantity: 5, unitPriceCents: 4000 }] },
        { name: '5 mg', priceCents: 2800, stock: null, tiers: [] },
      ],
    });
  });

  it('explains a wrong quantity discount next to its version', async () => {
    const { admin, gb } = await setup();
    const res = await admin.call(
      'POST',
      `/staff/gbs/${gb.id}/products`,
      product({
        variants: [{ name: '10 mg', priceCents: 4500, tiers: [{ minQuantity: 5, unitPriceCents: 5000 }] }],
      }),
    );
    expect(res.status).toBe(400);
    expect(res.body?.error.fields['variants.0.tiers']).toMatch(/más bajo que el precio normal/);
    const empty = await admin.call('POST', `/staff/gbs/${gb.id}/products`, product({ variants: [] }));
    expect(empty.body?.error.fields.variants).toMatch(/al menos una versión/);
  });

  it('shows customers only open GBs, visible products and active versions', async () => {
    const { admin, gb, customer } = await setup();
    const id = (await admin.call('POST', `/staff/gbs/${gb.id}/products`, product())).body?.id as string;
    await admin.call('POST', `/staff/gbs/${gb.id}/products`, product({ name: 'Oculto', visible: false }));
    expect((await customer.call('GET', '/gbs/diciembre/catalog')).status).toBe(404);

    await admin.call('POST', `/staff/gbs/${gb.id}/status`, { action: 'open' });
    const before = await customer.call('GET', '/gbs/diciembre/catalog');
    expect(before.body?.products.map((p: { name: string }) => p.name)).toEqual(['Producto A']);

    const staff = await admin.call('GET', `/staff/gbs/${gb.id}/catalog`);
    const keep = staff.body?.products.find((p: { id: string }) => p.id === id).variants[0];
    await admin.call(
      'PUT',
      `/staff/gbs/${gb.id}/products/${id}`,
      product({ variants: [{ ...keep, priceCents: 4200 }] }),
    );

    const after = await customer.call('GET', '/gbs/diciembre/catalog');
    expect(after.body?.products[0].variants).toEqual([
      {
        id: keep.id,
        name: '10 mg',
        priceCents: 4200,
        stock: 200,
        active: true,
        tiers: [{ minQuantity: 5, unitPriceCents: 4000 }],
      },
    ]);
    const staffAfter = await admin.call('GET', `/staff/gbs/${gb.id}/catalog`);
    const versions = staffAfter.body?.products.find((p: { id: string }) => p.id === id).variants;
    expect(versions.map((v: { active: boolean }) => v.active)).toEqual([true, false]);
  });

  it('refuses a category of another GB', async () => {
    const { admin, gb } = await setup();
    const other = (await admin.call('POST', '/admin/gbs', { name: 'Otro' })).body?.gb as { id: string };
    const cat = await admin.call('POST', `/staff/gbs/${other.id}/categories`, { name: 'Ajena' });
    const res = await admin.call(
      'POST',
      `/staff/gbs/${gb.id}/products`,
      product({ categoryId: cat.body?.category.id }),
    );
    expect(res.body?.error.code).toBe('bad_category');
  });

  it('uploads real images only and serves them to signed-in accounts', async () => {
    const { admin, gb, customer } = await setup();
    const upload = async (bytes: Uint8Array<ArrayBuffer>, name: string) => {
      const form = new FormData();
      form.append('file', new Blob([bytes]), name);
      const res = await t.app.request(`/staff/gbs/${gb.id}/images`, {
        method: 'POST',
        headers: { 'x-veweb': '1', origin: PUBLIC_URL, cookie: admin.cookie },
        body: form,
      });
      return { status: res.status, body: (await res.json()) as { id?: string; error?: { code: string } } };
    };

    const fake = await upload(new TextEncoder().encode('<script>alert(1)</script>'), 'foto.png');
    expect(fake.body.error?.code).toBe('bad_image');

    const ok = await upload(PNG, 'foto.png');
    expect(ok.status).toBe(201);
    const res = await t.app.request(`/files/${ok.body.id}`, { headers: { cookie: customer.cookie } });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect((await t.app.request(`/files/${ok.body.id}`)).status).toBe(401);

    const withImage = await admin.call(
      'POST',
      `/staff/gbs/${gb.id}/products`,
      product({ imageFileId: ok.body.id }),
    );
    expect(withImage.status).toBe(201);
  });
});
