import { accounts } from '@veweb/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { hashPassword } from '../lib/password';
import { stepAt, totpCode } from '../lib/totp';
import { syncRootAdmin } from '../services/root';
import { TEST_DATABASE_URL, useTestApi } from '../test/helpers';

const PASSWORD = 'caballo-bateria-grapa';
const ROOT_SECRET = 'JBSWY3DPEHPK3PXP';

describe.skipIf(!TEST_DATABASE_URL)('second step (authenticator app)', () => {
  const t = useTestApi();
  const db = t.deps.db;
  const codeNow = (secret: string) => totpCode(secret, stepAt(t.deps.now()));

  async function superadmin() {
    await db
      .insert(accounts)
      .values({ email: 'sara@example.com', passwordHash: await hashPassword(PASSWORD), isSuperadmin: true });
    const browser = t.browser();
    const res = await browser.call('POST', '/auth/signin', {
      identifier: 'sara@example.com',
      password: PASSWORD,
    });
    return { browser, res };
  }

  it('asks a new superadmin to set up the app, then the code at every sign-in', async () => {
    const { browser, res } = await superadmin();
    expect(res.body?.secondStep).toBe('setup');

    const setup = await browser.call('POST', '/auth/totp/setup');
    expect(setup.body?.otpauthUrl).toMatch(/^otpauth:\/\/totp\/veweb:sara%40example\.com/);
    const secret = setup.body?.secret as string;

    const wrong = await browser.call('POST', '/auth/totp/confirm', { code: '000000' });
    expect(wrong.body?.error.code).toBe('bad_code');
    const confirmed = await browser.call('POST', '/auth/totp/confirm', { code: codeNow(secret) });
    expect(confirmed.body?.recoveryCodes).toHaveLength(10);
    expect((await browser.call('GET', '/auth/me')).body?.elevated).toBe(true);

    t.advance(60_000);
    const again = t.browser();
    const signIn = await again.call('POST', '/auth/signin', {
      identifier: 'sara@example.com',
      password: PASSWORD,
    });
    expect(signIn.body?.secondStep).toBe('code');
    expect((await again.call('GET', '/auth/me')).body).toMatchObject({ elevated: false, secondStep: 'code' });

    const code = codeNow(secret);
    expect((await again.call('POST', '/auth/second-step', { code })).body?.elevated).toBe(true);
    expect((await again.call('GET', '/auth/me')).body?.elevated).toBe(true);

    // The same code cannot be used twice.
    const third = t.browser();
    await third.call('POST', '/auth/signin', { identifier: 'sara@example.com', password: PASSWORD });
    const replay = await third.call('POST', '/auth/second-step', { code });
    expect(replay.body?.error.code).toBe('bad_code');
  });

  it('takes each recovery code once', async () => {
    const { browser } = await superadmin();
    const secret = (await browser.call('POST', '/auth/totp/setup')).body?.secret as string;
    const codes = (await browser.call('POST', '/auth/totp/confirm', { code: codeNow(secret) })).body
      ?.recoveryCodes as string[];

    const other = t.browser();
    await other.call('POST', '/auth/signin', { identifier: 'sara@example.com', password: PASSWORD });
    const recovery = codes[0]?.toLowerCase() ?? '';
    expect((await other.call('POST', '/auth/second-step', { code: recovery })).status).toBe(200);

    const reuse = t.browser();
    await reuse.call('POST', '/auth/signin', { identifier: 'sara@example.com', password: PASSWORD });
    expect((await reuse.call('POST', '/auth/second-step', { code: recovery })).status).toBe(400);
  });

  it('signs the root administrator in with the code from the .env', async () => {
    const deps = {
      ...t.deps,
      config: {
        ...t.deps.config,
        ROOT_ADMIN_EMAIL: 'root@example.com',
        ROOT_ADMIN_PASSWORD_HASH: await hashPassword(PASSWORD),
        ROOT_ADMIN_TOTP_SECRET: ROOT_SECRET,
      },
    };
    await syncRootAdmin(deps);
    const browser = t.browser();
    const signIn = await browser.call('POST', '/auth/signin', {
      identifier: 'root@example.com',
      password: PASSWORD,
    });
    expect(signIn.body?.secondStep).toBe('code');
    const res = await browser.call('POST', '/auth/second-step', { code: codeNow(ROOT_SECRET) });
    expect(res.body?.elevated).toBe(true);
    // Its app is changed only on the server.
    expect((await browser.call('POST', '/auth/totp/setup')).status).toBe(403);
  });

  it('locks after five wrong codes', async () => {
    const { browser } = await superadmin();
    const secret = (await browser.call('POST', '/auth/totp/setup')).body?.secret as string;
    await browser.call('POST', '/auth/totp/confirm', { code: codeNow(secret) });
    const other = t.browser();
    await other.call('POST', '/auth/signin', { identifier: 'sara@example.com', password: PASSWORD });
    for (let i = 0; i < 5; i += 1) await other.call('POST', '/auth/second-step', { code: '000000' });
    const locked = await other.call('POST', '/auth/second-step', { code: codeNow(secret) });
    expect(locked.status).toBe(429);
    const [row] = await db.select().from(accounts).where(eq(accounts.email, 'sara@example.com'));
    expect(row?.lockedUntil).not.toBeNull();
  });
});
