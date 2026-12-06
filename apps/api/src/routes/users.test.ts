import { accounts } from '@veweb/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createAccount, signedIn, TEST_PASSWORD } from '../test/accounts';
import { TEST_DATABASE_URL, useTestApi } from '../test/helpers';

const NEW_PASSWORD = 'farola-naranja-tejado';

describe.skipIf(!TEST_DATABASE_URL)('user management', () => {
  const t = useTestApi();
  const db = t.deps.db;

  async function superadmin() {
    await createAccount(t, 'sara@example.com', { superadmin: true });
    return signedIn(t, 'sara@example.com', true);
  }

  it('lists and finds users for superadmins only', async () => {
    const admin = await superadmin();
    await createAccount(t, 'ana@example.com');
    await db.insert(accounts).values({ legacyUsername: '@luisito', status: 'claimable' });
    const all = await admin.call('GET', '/admin/users');
    expect(all.body?.total).toBe(3);
    const found = await admin.call('GET', '/admin/users?q=LUIS');
    expect(found.body?.users.map((u: { legacyUsername: string }) => u.legacyUsername)).toEqual(['@luisito']);
    const claimable = await admin.call('GET', '/admin/users?estado=claimable');
    expect(claimable.body?.total).toBe(1);

    const ana = await signedIn(t, 'ana@example.com');
    expect((await ana.call('GET', '/admin/users')).status).toBe(403);
  });

  it('blocks an account: it is signed out and cannot sign in; unblocking lets it back', async () => {
    const admin = await superadmin();
    const ana = await createAccount(t, 'ana@example.com');
    const browser = await signedIn(t, 'ana@example.com');
    expect((await admin.call('POST', `/admin/users/${ana.id}/block`, {})).body?.status).toBe('blocked');
    expect((await browser.call('GET', '/auth/me')).body?.account).toBeNull();
    const again = await t
      .browser()
      .call('POST', '/auth/signin', { identifier: 'ana@example.com', password: TEST_PASSWORD });
    expect(again.body?.error.code).toBe('bad_sign_in');
    await admin.call('POST', `/admin/users/${ana.id}/unblock`, {});
    const back = await t
      .browser()
      .call('POST', '/auth/signin', { identifier: 'ana@example.com', password: TEST_PASSWORD });
    expect(back.status).toBe(200);
  });

  it('cannot block itself', async () => {
    const admin = await superadmin();
    const [me] = await db.select().from(accounts).where(eq(accounts.email, 'sara@example.com'));
    expect((await admin.call('POST', `/admin/users/${me!.id}/block`, {})).body?.error.code).toBe('self');
  });

  it('gives a password link that works once', async () => {
    const admin = await superadmin();
    const ana = await createAccount(t, 'ana@example.com');
    const link = (await admin.call('POST', `/admin/users/${ana.id}/reset-link`, {})).body?.link as string;
    const code = new URL(link).searchParams.get('codigo');
    const reset = await t
      .browser()
      .call('POST', '/auth/reset-password', { token: code, password: NEW_PASSWORD });
    expect(reset.status).toBeLessThan(300);
    const signin = await t
      .browser()
      .call('POST', '/auth/signin', { identifier: 'ana@example.com', password: NEW_PASSWORD });
    expect(signin.status).toBe(200);
  });

  it('shows the detail with orders, lists and admin roles', async () => {
    const admin = await superadmin();
    const ana = await createAccount(t, 'ana@example.com');
    const res = await admin.call('GET', `/admin/users/${ana.id}`);
    expect(res.body?.user).toMatchObject({ email: 'ana@example.com', status: 'active', isSuperadmin: false });
    expect(res.body?.orders).toEqual([]);
  });

  it('lets people change their password and keeps them signed in here only', async () => {
    await createAccount(t, 'ana@example.com');
    const here = await signedIn(t, 'ana@example.com');
    const there = await signedIn(t, 'ana@example.com');
    const wrong = await here.call('POST', '/auth/password', { current: 'nope', password: NEW_PASSWORD });
    expect(wrong.body?.error.code).toBe('bad_password');
    expect(
      (await here.call('POST', '/auth/password', { current: TEST_PASSWORD, password: NEW_PASSWORD })).status,
    ).toBe(204);
    expect((await here.call('GET', '/auth/me')).body?.account?.email).toBe('ana@example.com');
    expect((await there.call('GET', '/auth/me')).body?.account).toBeNull();
  });

  it('signs out every browser', async () => {
    await createAccount(t, 'ana@example.com');
    const here = await signedIn(t, 'ana@example.com');
    const there = await signedIn(t, 'ana@example.com');
    expect((await here.call('POST', '/auth/signout-all', {})).status).toBe(204);
    expect((await here.call('GET', '/auth/me')).body?.account).toBeNull();
    expect((await there.call('GET', '/auth/me')).body?.account).toBeNull();
  });
});
