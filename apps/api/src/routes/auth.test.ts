import { randomBytes } from 'node:crypto';
import { accounts, emailOutbox, invitations, platformSettings, sessions } from '@veweb/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { hashToken } from '../lib/crypto';
import { botScryptHash, hashPassword } from '../lib/password';
import { syncRootAdmin } from '../services/root';
import { TEST_DATABASE_URL, useTestApi } from '../test/helpers';

const PASSWORD = 'caballo-bateria-grapa';

describe.skipIf(!TEST_DATABASE_URL)('accounts', () => {
  const t = useTestApi();
  const db = t.deps.db;

  async function invite(values: Partial<typeof invitations.$inferInsert> = {}) {
    const code = `inv-${randomBytes(8).toString('hex')}`;
    await db.insert(invitations).values({ codeHash: hashToken(code), kind: 'group', maxUses: 5, ...values });
    return code;
  }

  async function setMode(mode: 'open' | 'invite') {
    await db.update(platformSettings).set({ registrationMode: mode }).where(eq(platformSettings.id, 1));
  }

  describe('sign-up in invitation mode', () => {
    it('needs an invitation', async () => {
      const res = await t
        .browser()
        .call('POST', '/auth/signup', { email: 'ana@example.com', password: PASSWORD });
      expect(res.status).toBe(403);
      expect(res.body?.error.code).toBe('registration_closed');
    });

    it('creates the account with a group invitation, signs in and queues the confirmation email', async () => {
      const code = await invite();
      const browser = t.browser();
      const res = await browser.call('POST', '/auth/signup', {
        email: ' Ana@Example.com ',
        password: PASSWORD,
        invitation: code,
      });
      expect(res.status).toBe(201);
      expect(res.body?.account).toMatchObject({ email: 'ana@example.com', emailVerified: false });
      expect(browser.cookie).toMatch(/^veweb_session=/);

      const [used] = await db.select().from(invitations);
      expect(used?.uses).toBe(1);

      const me = await browser.call('GET', '/auth/me');
      expect(me.body?.account.email).toBe('ana@example.com');

      const [email] = await db.select().from(emailOutbox);
      expect(email).toMatchObject({ toEmail: 'ana@example.com', template: 'verify_email', priority: 0 });
      expect(email?.params.link).toMatch(/^http:\/\/veweb\.test\/verificar\?codigo=/);
    });

    it('keeps a personal invitation to its own address', async () => {
      const code = await invite({ kind: 'personal', email: 'luis@example.com', maxUses: 1 });
      const wrong = await t.browser().call('POST', '/auth/signup', {
        email: 'otro@example.com',
        password: PASSWORD,
        invitation: code,
      });
      expect(wrong.status).toBe(400);
      expect(wrong.body?.error.fields.email).toBeDefined();
      const right = await t.browser().call('POST', '/auth/signup', {
        email: 'luis@example.com',
        password: PASSWORD,
        invitation: code,
      });
      expect(right.status).toBe(201);
      const again = await t.browser().call('POST', '/auth/signup', {
        email: 'luis@example.com',
        password: PASSWORD,
        invitation: code,
      });
      expect(again.body?.error.code).toBe('bad_invitation');
    });

    it('refuses an expired or revoked invitation', async () => {
      const expired = await invite({ expiresAt: new Date('2026-11-01T00:00:00Z') });
      const revoked = await invite({ revokedAt: new Date('2026-11-01T00:00:00Z') });
      for (const code of [expired, revoked]) {
        const res = await t.browser().call('POST', '/auth/signup', {
          email: 'ana@example.com',
          password: PASSWORD,
          invitation: code,
        });
        expect(res.body?.error.code).toBe('bad_invitation');
      }
    });

    it('tells the sign-up screen whether the invitation works', async () => {
      const code = await invite({ kind: 'personal', email: 'luis@example.com' });
      const ok = await t.browser().call('GET', `/auth/registration?invitacion=${code}`);
      expect(ok.body).toEqual({ mode: 'invite', invitation: { valid: true, email: 'luis@example.com' } });
      const bad = await t.browser().call('GET', '/auth/registration?invitacion=nope');
      expect(bad.body?.invitation.valid).toBe(false);
    });

    it('hands a bot account over through its claim invitation', async () => {
      const [bot] = await db
        .insert(accounts)
        .values({ legacyUsername: 'pepe', status: 'claimable' })
        .returning({ id: accounts.id });
      const code = await invite({ kind: 'personal', maxUses: 1, claimAccountId: bot?.id });
      const res = await t.browser().call('POST', '/auth/signup', {
        email: 'pepe@example.com',
        password: PASSWORD,
        invitation: code,
      });
      expect(res.status).toBe(201);
      expect(res.body?.account.id).toBe(bot?.id);
      const [claimed] = await db
        .select()
        .from(accounts)
        .where(eq(accounts.id, bot?.id ?? ''));
      expect(claimed).toMatchObject({ email: 'pepe@example.com', status: 'active', legacyUsername: 'pepe' });
    });
  });

  describe('sign-up in open mode', () => {
    it('needs no invitation', async () => {
      await setMode('open');
      const res = await t
        .browser()
        .call('POST', '/auth/signup', { email: 'ana@example.com', password: PASSWORD });
      expect(res.status).toBe(201);
    });

    it('refuses a taken email and a weak password', async () => {
      await setMode('open');
      await t.browser().call('POST', '/auth/signup', { email: 'ana@example.com', password: PASSWORD });
      const taken = await t
        .browser()
        .call('POST', '/auth/signup', { email: 'ANA@example.com', password: PASSWORD });
      expect(taken.status).toBe(409);
      const weak = await t
        .browser()
        .call('POST', '/auth/signup', { email: 'eva@example.com', password: '1234567890' });
      expect(weak.status).toBe(400);
      expect(weak.body?.error.fields.password).toMatch(/todo el mundo prueba/);
      const short = await t
        .browser()
        .call('POST', '/auth/signup', { email: 'eva@example.com', password: 'corta' });
      expect(short.body?.error.fields.password).toMatch(/10 caracteres/);
      const badEmail = await t.browser().call('POST', '/auth/signup', { email: 'eva', password: PASSWORD });
      expect(badEmail.body?.error.fields.email).toMatch(/correo válido/);
    });
  });

  describe('email confirmation', () => {
    it('confirms with the link once', async () => {
      await setMode('open');
      const browser = t.browser();
      await browser.call('POST', '/auth/signup', { email: 'ana@example.com', password: PASSWORD });
      const code = await t.lastLinkCode('ana@example.com', 'verify_email');
      expect((await browser.call('POST', '/auth/verify-email', { token: code })).status).toBe(204);
      expect((await browser.call('GET', '/auth/me')).body?.account.emailVerified).toBe(true);
      const again = await browser.call('POST', '/auth/verify-email', { token: code });
      expect(again.body?.error.code).toBe('bad_link');
    });

    it('refuses an expired link', async () => {
      await setMode('open');
      await t.browser().call('POST', '/auth/signup', { email: 'ana@example.com', password: PASSWORD });
      const code = await t.lastLinkCode('ana@example.com', 'verify_email');
      t.advance(25 * 60 * 60 * 1000);
      const res = await t.browser().call('POST', '/auth/verify-email', { token: code });
      expect(res.body?.error.code).toBe('bad_link');
    });
  });

  describe('sign-in', () => {
    async function createAccount(email = 'ana@example.com') {
      await db.insert(accounts).values({ email, passwordHash: await hashPassword(PASSWORD) });
    }

    it('signs in, reads the account and signs out', async () => {
      await createAccount();
      const browser = t.browser();
      const res = await browser.call('POST', '/auth/signin', {
        identifier: 'ANA@example.com',
        password: PASSWORD,
      });
      expect(res.status).toBe(200);
      expect((await browser.call('GET', '/auth/me')).body?.account.email).toBe('ana@example.com');
      expect((await browser.call('POST', '/auth/signout')).status).toBe(204);
      expect((await browser.call('GET', '/auth/me')).body?.account).toBeNull();
      expect(await db.select().from(sessions)).toHaveLength(0);
    });

    it('gives the same answer for a wrong password and an unknown email', async () => {
      await createAccount();
      const wrong = await t
        .browser()
        .call('POST', '/auth/signin', { identifier: 'ana@example.com', password: 'x' });
      const unknown = await t
        .browser()
        .call('POST', '/auth/signin', { identifier: 'nadie@example.com', password: 'x' });
      expect(wrong.body).toEqual(unknown.body);
      expect(wrong.body?.error.message).toBe('El correo o la contraseña no son correctos.');
    });

    it('locks the account for a while after five failures', async () => {
      await createAccount();
      for (let i = 0; i < 5; i += 1) {
        await t.browser().call('POST', '/auth/signin', { identifier: 'ana@example.com', password: 'mal' });
      }
      const locked = await t
        .browser()
        .call('POST', '/auth/signin', { identifier: 'ana@example.com', password: PASSWORD });
      expect(locked.status).toBe(429);
      t.advance(16 * 60 * 1000);
      const later = await t
        .browser()
        .call('POST', '/auth/signin', { identifier: 'ana@example.com', password: PASSWORD });
      expect(later.status).toBe(200);
    });

    it('takes a bot account by its old username and moves its hash to Argon2id', async () => {
      const legacy = await botScryptHash(PASSWORD, randomBytes(16));
      await db.insert(accounts).values({ legacyUsername: 'pepe', status: 'claimable', passwordHash: legacy });
      const res = await t.browser().call('POST', '/auth/signin', { identifier: 'Pepe', password: PASSWORD });
      expect(res.status).toBe(200);
      expect(res.body?.account.needsEmail).toBe(true);
      const [row] = await db.select().from(accounts).where(eq(accounts.legacyUsername, 'pepe'));
      expect(row?.passwordHash).toMatch(/^\$argon2id\$/);
    });

    it('limits how fast one address can try', async () => {
      await createAccount();
      let last = 0;
      for (let i = 0; i < 21; i += 1) {
        last = (
          await t.browser().call('POST', '/auth/signin', { identifier: `x${i}@example.com`, password: 'x' })
        ).status;
      }
      expect(last).toBe(429);
    });
  });

  describe('password reset', () => {
    it('sets a new password and signs out the other browsers', async () => {
      await db
        .insert(accounts)
        .values({ email: 'ana@example.com', passwordHash: await hashPassword(PASSWORD) });
      const old = t.browser();
      await old.call('POST', '/auth/signin', { identifier: 'ana@example.com', password: PASSWORD });

      expect(
        (await t.browser().call('POST', '/auth/forgot-password', { email: 'ana@example.com' })).status,
      ).toBe(204);
      const code = await t.lastLinkCode('ana@example.com', 'reset_password');
      const reset = await t
        .browser()
        .call('POST', '/auth/reset-password', { token: code, password: 'otra-contrasena-larga' });
      expect(reset.status).toBe(204);

      expect((await old.call('GET', '/auth/me')).body?.account).toBeNull();
      const signIn = await t
        .browser()
        .call('POST', '/auth/signin', { identifier: 'ana@example.com', password: 'otra-contrasena-larga' });
      expect(signIn.status).toBe(200);
      const templates = (await db.select().from(emailOutbox)).map((e) => e.template);
      expect(templates).toContain('password_changed');
    });

    it('answers the same for an unknown email and sends nothing', async () => {
      const res = await t.browser().call('POST', '/auth/forgot-password', { email: 'nadie@example.com' });
      expect(res.status).toBe(204);
      expect(await db.select().from(emailOutbox)).toHaveLength(0);
    });
  });

  describe('root administrator', () => {
    const rootConfig = {
      ROOT_ADMIN_EMAIL: 'Root@Example.com',
      ROOT_ADMIN_TOTP_SECRET: 'JBSWY3DPEHPK3PXP',
    };

    it('is created from the .env, signs in, and cannot reset its password by email', async () => {
      const deps = {
        ...t.deps,
        config: { ...t.deps.config, ...rootConfig, ROOT_ADMIN_PASSWORD_HASH: await hashPassword(PASSWORD) },
      };
      expect(await syncRootAdmin(deps)).toBe('created');
      const [root] = await db.select().from(accounts).where(eq(accounts.isRoot, true));
      expect(root).toMatchObject({ email: 'root@example.com', isSuperadmin: true, status: 'active' });
      expect(root?.totpSecret).toMatch(/^v1:/);

      const signIn = await t
        .browser()
        .call('POST', '/auth/signin', { identifier: 'root@example.com', password: PASSWORD });
      expect(signIn.status).toBe(200);

      await t.browser().call('POST', '/auth/forgot-password', { email: 'root@example.com' });
      expect(await db.select().from(emailOutbox)).toHaveLength(0);
    });

    it('is blocked when removed from the .env', async () => {
      const deps = {
        ...t.deps,
        config: { ...t.deps.config, ...rootConfig, ROOT_ADMIN_PASSWORD_HASH: await hashPassword(PASSWORD) },
      };
      await syncRootAdmin(deps);
      expect(await syncRootAdmin(t.deps)).toBe('blocked');
      const signIn = await t
        .browser()
        .call('POST', '/auth/signin', { identifier: 'root@example.com', password: PASSWORD });
      expect(signIn.status).toBe(400);
    });

    it('refuses an email that belongs to an ordinary account', async () => {
      await db.insert(accounts).values({ email: 'root@example.com' });
      const deps = { ...t.deps, config: { ...t.deps.config, ...rootConfig, ROOT_ADMIN_PASSWORD_HASH: 'x' } };
      await expect(syncRootAdmin(deps)).rejects.toThrow(/ordinary account/);
    });
  });
});
