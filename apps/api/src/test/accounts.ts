import { accounts } from '@veweb/db';
import { encryptText } from '../lib/crypto';
import { hashPassword } from '../lib/password';
import { stepAt, totpCode } from '../lib/totp';
import type { useTestApi } from './helpers';

export const TEST_PASSWORD = 'caballo-bateria-grapa';
export const TEST_TOTP = 'JBSWY3DPEHPK3PXP';

type TestApi = ReturnType<typeof useTestApi>;

let hashed: string | null = null;

/** Creates a confirmed account; `superadmin` and `totp` as asked. */
export async function createAccount(
  t: TestApi,
  email: string,
  options: { superadmin?: boolean; totp?: boolean; root?: boolean } = {},
) {
  hashed ??= await hashPassword(TEST_PASSWORD);
  const [account] = await t.deps.db
    .insert(accounts)
    .values({
      email,
      passwordHash: hashed,
      emailVerifiedAt: t.deps.now(),
      isSuperadmin: options.superadmin ?? false,
      isRoot: options.root ?? false,
      totpSecret: options.totp || options.superadmin ? encryptText(t.deps.dataKey, TEST_TOTP) : null,
    })
    .returning();
  if (!account) throw new Error('not created');
  return account;
}

/** A browser signed in as the account; with `elevated`, past the app code too. */
export async function signedIn(t: TestApi, email: string, elevated = false) {
  const browser = t.browser();
  const res = await browser.call('POST', '/auth/signin', { identifier: email, password: TEST_PASSWORD });
  if (res.status !== 200) throw new Error(`sign-in failed: ${JSON.stringify(res.body)}`);
  if (elevated) {
    // Each code works once: move the clock to a fresh step.
    t.advance(30_000);
    const code = totpCode(TEST_TOTP, stepAt(t.deps.now()));
    const step = await browser.call('POST', '/auth/second-step', { code });
    if (step.status !== 200) throw new Error(`second step failed: ${JSON.stringify(step.body)}`);
  }
  return browser;
}
