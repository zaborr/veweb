import { accessEntries, accounts, auditLog, gbs, notifications } from '@veweb/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createAccount, signedIn, TEST_PASSWORD } from '../test/accounts';
import { TEST_DATABASE_URL, useTestApi } from '../test/helpers';

describe.skipIf(!TEST_DATABASE_URL)('GBs, admins and access', () => {
  const t = useTestApi();
  const db = t.deps.db;

  async function superadmin() {
    await createAccount(t, 'sara@example.com', { superadmin: true });
    return signedIn(t, 'sara@example.com', true);
  }

  async function newGb(admin: Awaited<ReturnType<typeof superadmin>>, name: string) {
    const res = await admin.call('POST', '/admin/gbs', { name });
    expect(res.status).toBe(201);
    return res.body?.gb as { id: string; slug: string };
  }

  describe('organisers', () => {
    it('lets an organiser create a GB, run it and change its team, but not others', async () => {
      const admin = await superadmin();
      await createAccount(t, 'olga@example.com', { totp: true });
      expect((await admin.call('POST', '/admin/organizers', { email: 'olga@example.com' })).status).toBe(201);
      const olga = await signedIn(t, 'olga@example.com', true);

      const created = await olga.call('POST', '/staff/gbs', { name: 'De Olga' });
      expect(created.status).toBe(201);
      const gbId = created.body?.gb.id as string;
      const mine = await olga.call('GET', '/staff/gbs');
      expect(mine.body?.gbs.map((g: { id: string }) => g.id)).toEqual([gbId]);

      await createAccount(t, 'pablo@example.com', { totp: true });
      expect(
        (await olga.call('POST', `/staff/gbs/${gbId}/team`, { email: 'pablo@example.com' })).status,
      ).toBe(201);
      const team = await olga.call('GET', `/staff/gbs/${gbId}/team`);
      expect(team.body?.admins.map((a: { email: string }) => a.email)).toEqual([
        'olga@example.com',
        'pablo@example.com',
      ]);

      // Pablo runs it, but the team is not his to change.
      const pablo = await signedIn(t, 'pablo@example.com', true);
      expect(
        (await pablo.call('POST', `/staff/gbs/${gbId}/team`, { email: 'sara@example.com' })).status,
      ).toBe(403);
      expect((await pablo.call('POST', '/staff/gbs', { name: 'Mío' })).status).toBe(403);

      // Another GB is not hers, and the platform stays closed to her.
      const other = await newGb(admin, 'Otro');
      expect(
        (await olga.call('POST', `/staff/gbs/${other.id}/team`, { email: 'pablo@example.com' })).status,
      ).toBe(404);
      expect((await olga.call('GET', '/admin/gbs')).status).toBe(403);
    });

    it('tells everyone running a GB when its payment methods change', async () => {
      const admin = await superadmin();
      const gb = await newGb(admin, 'Con wallet');
      const pablo = await createAccount(t, 'pablo@example.com', { totp: true });
      await admin.call('POST', `/staff/gbs/${gb.id}/team`, { email: 'pablo@example.com' });
      const res = await admin.call('POST', `/staff/gbs/${gb.id}/methods`, {
        kind: 'manual',
        name: 'Bizum',
        instructions: 'Al 600 000 000',
      });
      expect(res.status).toBe(201);
      const notes = await db.select().from(notifications);
      expect(notes.map((n) => n.accountId).sort()).toEqual(
        [
          pablo.id,
          (await db.select().from(accounts).where(eq(accounts.email, 'sara@example.com')))[0]!.id,
        ].sort(),
      );
      expect(notes[0]?.title).toBe('Cambio en las formas de pago de Con wallet');
      expect(notes[0]?.body).toBe('sara@example.com ha añadido esta forma de pago: Bizum');
    });
  });

  describe('closed GBs', () => {
    it('stay only for those with an order in them, and their admins', async () => {
      const admin = await superadmin();
      const gb = await newGb(admin, 'Noviembre');
      await admin.call('POST', `/staff/gbs/${gb.id}/products`, {
        name: 'Producto A',
        variants: [{ name: 'V', priceCents: 1000 }],
      });
      const variantId = (await admin.call('GET', `/staff/gbs/${gb.id}/catalog`)).body?.products[0].variants[0]
        .id;
      await admin.call('POST', `/staff/gbs/${gb.id}/status`, { action: 'open' });
      await createAccount(t, 'ana@example.com');
      await createAccount(t, 'luis@example.com');
      const ana = await signedIn(t, 'ana@example.com');
      const luis = await signedIn(t, 'luis@example.com');
      await ana.call('PUT', `/gbs/${gb.slug}/cart/${variantId}`, { quantity: 1 });
      expect((await ana.call('POST', `/gbs/${gb.slug}/orders`, {})).status).toBe(201);
      await admin.call('PATCH', `/staff/gbs/${gb.id}`, { minUnits: 10 });
      expect((await luis.call('GET', `/gbs/${gb.slug}`)).body?.gb).toMatchObject({ minUnits: 10, units: 1 });
      expect((await admin.call('GET', `/staff/gbs/${gb.id}/close-preview`)).body).toEqual({
        unpaidOrders: 1,
        unpaidCents: 1000,
        cartsWithItems: 0,
        units: 1,
        minUnits: 10,
      });
      expect((await admin.call('POST', `/staff/gbs/${gb.id}/status`, { action: 'close' })).status).toBe(200);

      const slugs = async (who: typeof ana) =>
        ((await who.call('GET', '/gbs')).body?.gbs as { slug: string }[]).map((g) => g.slug);
      expect(await slugs(ana)).toEqual([gb.slug]);
      expect(await slugs(luis)).toEqual([]);
      expect((await luis.call('GET', `/gbs/${gb.slug}`)).status).toBe(404);
      expect((await ana.call('GET', `/gbs/${gb.slug}`)).status).toBe(200);
      expect(await slugs(admin)).toEqual([gb.slug]);
    });
  });

  describe('platform', () => {
    it('lets a superadmin with the app code create GBs with free addresses', async () => {
      const admin = await superadmin();
      expect((await newGb(admin, 'GB de Diciembre')).slug).toBe('gb-de-diciembre');
      expect((await newGb(admin, 'GB de diciembre')).slug).toBe('gb-de-diciembre-2');
      const log = await db.select().from(auditLog);
      expect(log.map((l) => l.action)).toEqual(['gb.create', 'gb.create']);
    });

    it('refuses customers and superadmins without the app code', async () => {
      await createAccount(t, 'ana@example.com');
      const customer = await signedIn(t, 'ana@example.com');
      expect((await customer.call('POST', '/admin/gbs', { name: 'X GB' })).status).toBe(403);
      await createAccount(t, 'sara@example.com', { superadmin: true });
      const halfway = await signedIn(t, 'sara@example.com');
      const res = await halfway.call('POST', '/admin/gbs', { name: 'X GB' });
      expect(res.body?.error.code).toBe('second_step');
    });

    it('keeps the root administrator out of every list and untouchable', async () => {
      const admin = await superadmin();
      const root = await createAccount(t, 'root@example.com', { superadmin: true, root: true });
      await createAccount(t, 'otro@example.com');
      await admin.call('POST', '/admin/superadmins', { email: 'otro@example.com' });
      const list = await admin.call('GET', '/admin/superadmins');
      expect(list.body?.superadmins.map((s: { email: string }) => s.email)).toEqual([
        'otro@example.com',
        'sara@example.com',
      ]);
      expect((await admin.call('DELETE', `/admin/superadmins/${root.id}`)).status).toBe(404);
      expect((await admin.call('POST', '/admin/superadmins', { email: 'root@example.com' })).status).toBe(
        404,
      );
      const [still] = await db.select().from(accounts).where(eq(accounts.id, root.id));
      expect(still?.isSuperadmin).toBe(true);
    });

    it('removes a superadmin and signs them out', async () => {
      const admin = await superadmin();
      const other = await createAccount(t, 'otro@example.com', { superadmin: true });
      const theirs = await signedIn(t, 'otro@example.com', true);
      expect((await admin.call('DELETE', `/admin/superadmins/${other.id}`)).status).toBe(204);
      expect((await theirs.call('GET', '/auth/me')).body?.account).toBeNull();
    });

    it('switches the registration mode', async () => {
      const admin = await superadmin();
      await admin.call('PATCH', '/admin/settings', { registrationMode: 'open' });
      const res = await t
        .browser()
        .call('POST', '/auth/signup', { email: 'nuevo@example.com', password: TEST_PASSWORD });
      expect(res.status).toBe(201);
    });

    it('answers 404 to a malformed id', async () => {
      const admin = await superadmin();
      expect((await admin.call('GET', '/admin/gbs/not-a-uuid/admins')).status).toBe(404);
    });
  });

  describe('GB admins', () => {
    it('makes a named admin answer the app code and run only their GBs', async () => {
      const admin = await superadmin();
      const mine = await newGb(admin, 'Mi GB');
      const other = await newGb(admin, 'Otro GB');
      await createAccount(t, 'gestor@example.com', { totp: true });
      expect(
        (await admin.call('POST', `/admin/gbs/${mine.id}/admins`, { email: 'gestor@example.com' })).status,
      ).toBe(201);

      const signIn = await t
        .browser()
        .call('POST', '/auth/signin', { identifier: 'gestor@example.com', password: TEST_PASSWORD });
      expect(signIn.body?.secondStep).toBe('code');

      const gestor = await signedIn(t, 'gestor@example.com', true);
      const list = await gestor.call('GET', '/staff/gbs');
      expect(list.body?.gbs.map((g: { id: string }) => g.id)).toEqual([mine.id]);
      expect((await gestor.call('GET', `/staff/gbs/${other.id}`)).status).toBe(404);

      const patch = await gestor.call('PATCH', `/staff/gbs/${mine.id}`, {
        description: 'Compra conjunta de diciembre',
        minUnits: 100,
        terms: 'Condiciones nuevas',
      });
      expect(patch.body?.gb).toMatchObject({ minUnits: 100, termsVersion: 2 });

      expect(
        (await gestor.call('POST', `/staff/gbs/${mine.id}/status`, { action: 'open' })).body?.gb.status,
      ).toBe('open');
      const bad = await gestor.call('POST', `/staff/gbs/${mine.id}/status`, { action: 'finish' });
      expect(bad.status).toBe(409);
    });

    it('needs the app code for staff pages', async () => {
      await createAccount(t, 'gestor@example.com', { totp: true });
      const halfway = await signedIn(t, 'gestor@example.com');
      expect((await halfway.call('GET', '/staff/gbs')).body?.error.code).toBe('second_step');
    });
  });

  describe('what customers see', () => {
    async function setup() {
      const admin = await superadmin();
      const gb = await newGb(admin, 'Abierto');
      await admin.call('POST', `/staff/gbs/${gb.id}/status`, { action: 'open' });
      await newGb(admin, 'Borrador');
      const ana = await createAccount(t, 'ana@example.com');
      return { admin, gb, ana, browser: await signedIn(t, 'ana@example.com') };
    }

    const slugs = (res: { body: unknown }) =>
      (res.body as { gbs: { slug: string }[] }).gbs.map((g) => g.slug);

    it('lists open GBs, never drafts', async () => {
      const { browser } = await setup();
      expect(slugs(await browser.call('GET', '/gbs'))).toEqual(['abierto']);
      expect((await browser.call('GET', '/gbs/borrador')).status).toBe(404);
      expect((await browser.call('GET', '/gbs/abierto')).body?.gb).toMatchObject({
        name: 'Abierto',
        isAdmin: false,
      });
    });

    it('hides a VIP or private GB until the account is on its list', async () => {
      const { admin, gb, browser } = await setup();
      await admin.call('PATCH', `/staff/gbs/${gb.id}`, { visibility: 'vip' });
      expect(slugs(await browser.call('GET', '/gbs'))).toEqual([]);
      await admin.call('POST', `/staff/gbs/${gb.id}/access/vip`, { email: 'ana@example.com' });
      expect(slugs(await browser.call('GET', '/gbs'))).toEqual(['abierto']);

      await admin.call('PATCH', `/staff/gbs/${gb.id}`, { visibility: 'visible', privateMode: true });
      expect(slugs(await browser.call('GET', '/gbs'))).toEqual([]);
      await admin.call('POST', `/staff/gbs/${gb.id}/access/member`, { email: 'ana@example.com' });
      expect(slugs(await browser.call('GET', '/gbs'))).toEqual(['abierto']);
    });

    it('hides every GB from a globally blocked account', async () => {
      const { admin, browser, ana } = await setup();
      await admin.call('POST', '/admin/access/blocked', { email: 'ana@example.com' });
      expect(slugs(await browser.call('GET', '/gbs'))).toEqual([]);
      const entries = await admin.call('GET', '/admin/access/blocked');
      expect(entries.body?.entries).toHaveLength(1);
      await admin.call('DELETE', `/admin/access/blocked/${entries.body?.entries[0].id}`);
      expect(slugs(await browser.call('GET', '/gbs'))).toEqual(['abierto']);
      expect(await db.select().from(accessEntries).where(eq(accessEntries.accountId, ana.id))).toHaveLength(
        0,
      );
    });

    it('answers a clear message for an unknown email', async () => {
      const { admin, gb } = await setup();
      const res = await admin.call('POST', `/staff/gbs/${gb.id}/access/vip`, { email: 'nadie@example.com' });
      expect(res.status).toBe(404);
      expect(res.body?.error.message).toMatch(/cree su cuenta/);
      expect(await db.select().from(gbs)).toHaveLength(2);
    });
  });
});
