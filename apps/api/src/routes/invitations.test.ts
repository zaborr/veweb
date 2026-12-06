import { randomBytes } from 'node:crypto';
import { accounts, gbAdmins, gbs, platformSettings } from '@veweb/db';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { botScryptHash } from '../lib/password';
import { createAccount, signedIn } from '../test/accounts';
import { TEST_DATABASE_URL, useTestApi } from '../test/helpers';

const NEW_PASSWORD = 'tortuga-verde-lampara';

describe.skipIf(!TEST_DATABASE_URL)('invitations and bot accounts', () => {
  const t = useTestApi();
  const db = t.deps.db;

  beforeEach(async () => {
    await db.update(platformSettings).set({ registrationMode: 'invite' }).where(eq(platformSettings.id, 1));
  });

  async function superadmin() {
    await createAccount(t, 'sara@example.com', { superadmin: true });
    return signedIn(t, 'sara@example.com', true);
  }

  const codeOf = (link: string) => new URL(link).searchParams.get('invitacion') ?? '';

  it('lets a group link open accounts until it is used up, then refuses it', async () => {
    const admin = await superadmin();
    const res = await admin.call('POST', '/invitations', { kind: 'group', maxUses: 2, expiresInDays: 7 });
    expect(res.status).toBe(201);
    const code = codeOf(res.body?.link);
    expect(res.body?.link).toContain('/alta?invitacion=');
    for (const who of ['a', 'b']) {
      const signup = await t.browser().call('POST', '/auth/signup', {
        email: `${who}@example.com`,
        password: NEW_PASSWORD,
        invitation: code,
      });
      expect(signup.status).toBe(201);
    }
    const third = await t.browser().call('POST', '/auth/signup', {
      email: 'c@example.com',
      password: NEW_PASSWORD,
      invitation: code,
    });
    expect(third.body?.error.code).toBe('bad_invitation');
    const list = await admin.call('GET', '/invitations');
    expect(list.body?.invitations[0]).toMatchObject({ kind: 'group', uses: 2, maxUses: 2, state: 'used' });
  });

  it('stops a revoked link', async () => {
    const admin = await superadmin();
    const res = await admin.call('POST', '/invitations', {
      kind: 'personal',
      email: 'luis@example.com',
      expiresInDays: 14,
    });
    expect((await admin.call('DELETE', `/invitations/${res.body?.id}`)).status).toBe(204);
    const signup = await t.browser().call('POST', '/auth/signup', {
      email: 'luis@example.com',
      password: NEW_PASSWORD,
      invitation: codeOf(res.body?.link),
    });
    expect(signup.body?.error.code).toBe('bad_invitation');
  });

  it('lets GB admins invite and see only their own links; customers cannot', async () => {
    const admin = await superadmin();
    await admin.call('POST', '/invitations', { kind: 'group', maxUses: 5, expiresInDays: 7 });
    const gbAdmin = await createAccount(t, 'gestor@example.com', { totp: true });
    const [gb] = await db.insert(gbs).values({ slug: 'gb', name: 'GB' }).returning();
    await db.insert(gbAdmins).values({ gbId: gb!.id, accountId: gbAdmin.id });
    const browser = await signedIn(t, 'gestor@example.com', true);
    expect((await browser.call('POST', '/invitations', { kind: 'personal', expiresInDays: 3 })).status).toBe(
      201,
    );
    const mine = await browser.call('GET', '/invitations');
    expect(mine.body?.invitations).toHaveLength(1);

    await createAccount(t, 'ana@example.com');
    const customer = await signedIn(t, 'ana@example.com');
    expect((await customer.call('GET', '/invitations')).status).toBe(403);
  });

  it('hands a bot web account over after signing in with the old username', async () => {
    const hash = await botScryptHash(NEW_PASSWORD, randomBytes(16));
    const [bot] = await db
      .insert(accounts)
      .values({ legacyUsername: 'pepe', passwordHash: hash, status: 'claimable' })
      .returning();
    const browser = t.browser();
    const signin = await browser.call('POST', '/auth/signin', { identifier: 'Pepe', password: NEW_PASSWORD });
    expect(signin.status).toBe(200);
    expect(signin.body?.account.needsEmail).toBe(true);

    const claimed = await browser.call('POST', '/auth/claim', { email: 'Pepe@Example.com ' });
    expect(claimed.status).toBe(200);
    expect(claimed.body?.account).toMatchObject({
      email: 'pepe@example.com',
      needsEmail: false,
      emailVerified: false,
    });
    const [row] = await db.select().from(accounts).where(eq(accounts.id, bot!.id));
    expect(row?.status).toBe('active');
    expect(row?.passwordHash?.startsWith('$argon2')).toBe(true);
    expect(await t.lastLinkCode('pepe@example.com', 'verify_email')).toBeTruthy();
    expect((await browser.call('POST', '/auth/claim', { email: 'otro@example.com' })).status).toBe(400);
  });

  it('refuses an email already in use when claiming', async () => {
    await createAccount(t, 'ana@example.com');
    const hash = await botScryptHash(NEW_PASSWORD, randomBytes(16));
    await db.insert(accounts).values({ legacyUsername: 'ana', passwordHash: hash, status: 'claimable' });
    const browser = t.browser();
    await browser.call('POST', '/auth/signin', { identifier: 'ana', password: NEW_PASSWORD });
    const res = await browser.call('POST', '/auth/claim', { email: 'ana@example.com' });
    expect(res.body?.error.code).toBe('email_taken');
  });

  it('lets a superadmin find a bot account and hand it over with a personal link', async () => {
    const [bot] = await db
      .insert(accounts)
      .values({ legacyUsername: '@luisito', status: 'claimable' })
      .returning();
    const admin = await superadmin();
    const found = await admin.call('GET', '/invitations/claimable?q=LUIS');
    expect(found.body?.accounts).toEqual([
      expect.objectContaining({ id: bot!.id, legacyUsername: '@luisito', hasPassword: false, orders: 0 }),
    ]);
    const res = await admin.call('POST', '/invitations', {
      kind: 'personal',
      expiresInDays: 14,
      claimAccountId: bot!.id,
    });
    expect(res.status).toBe(201);
    const signup = await t.browser().call('POST', '/auth/signup', {
      email: 'luis@example.com',
      password: NEW_PASSWORD,
      invitation: codeOf(res.body?.link),
    });
    expect(signup.body?.account.id).toBe(bot!.id);
    // Claimed: no longer offered.
    expect((await admin.call('GET', '/invitations/claimable?q=luis')).body?.accounts).toEqual([]);
  });

  it('keeps handing over bot accounts to superadmins', async () => {
    const [bot] = await db.insert(accounts).values({ legacyUsername: 'x1', status: 'claimable' }).returning();
    const gbAdmin = await createAccount(t, 'gestor@example.com', { totp: true });
    const [gb] = await db.insert(gbs).values({ slug: 'gb', name: 'GB' }).returning();
    await db.insert(gbAdmins).values({ gbId: gb!.id, accountId: gbAdmin.id });
    const browser = await signedIn(t, 'gestor@example.com', true);
    const res = await browser.call('POST', '/invitations', {
      kind: 'personal',
      expiresInDays: 3,
      claimAccountId: bot!.id,
    });
    expect(res.status).toBe(403);
    expect((await browser.call('GET', '/invitations/claimable?q=x1')).status).toBe(403);
  });
});
