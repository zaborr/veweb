import { accounts } from '@veweb/db';
import { and, eq, ne } from 'drizzle-orm';
import type { Deps } from '../context';
import { encryptText } from '../lib/crypto';
import { normalizeEmail } from './accounts';

/**
 * Makes the database match the root administrator of the .env, at every
 * start. The root is a superadmin that no list shows and no one can remove:
 * its email, password and TOTP secret change only in the .env. Removing it
 * from the .env blocks the account.
 */
export async function syncRootAdmin(deps: Deps): Promise<'none' | 'created' | 'updated' | 'blocked'> {
  const { ROOT_ADMIN_EMAIL, ROOT_ADMIN_PASSWORD_HASH, ROOT_ADMIN_TOTP_SECRET } = deps.config;
  const [current] = await deps.db.select().from(accounts).where(eq(accounts.isRoot, true));

  if (!ROOT_ADMIN_EMAIL || !ROOT_ADMIN_PASSWORD_HASH || !ROOT_ADMIN_TOTP_SECRET) {
    if (!current || current.status === 'blocked') return 'none';
    await deps.db
      .update(accounts)
      .set({ status: 'blocked', sessionVersion: current.sessionVersion + 1 })
      .where(eq(accounts.id, current.id));
    return 'blocked';
  }

  const email = normalizeEmail(ROOT_ADMIN_EMAIL);
  const [clash] = await deps.db
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.email, email), ne(accounts.isRoot, true)));
  if (clash) {
    throw new Error(
      `ROOT_ADMIN_EMAIL ${email} already belongs to an ordinary account: use another address for the root administrator.`,
    );
  }

  const now = deps.now();
  const values = {
    email,
    passwordHash: ROOT_ADMIN_PASSWORD_HASH,
    totpSecret: encryptText(deps.dataKey, ROOT_ADMIN_TOTP_SECRET),
    isSuperadmin: true,
    status: 'active' as const,
    emailVerifiedAt: current?.emailVerifiedAt ?? now,
  };

  if (!current) {
    await deps.db.insert(accounts).values({ ...values, isRoot: true });
    return 'created';
  }
  // A changed password hash or email signs the root out everywhere.
  const changed = current.passwordHash !== ROOT_ADMIN_PASSWORD_HASH || current.email !== email;
  await deps.db
    .update(accounts)
    .set({
      ...values,
      lockedUntil: null,
      failedSignIns: 0,
      sessionVersion:
        changed || current.status === 'blocked' ? current.sessionVersion + 1 : current.sessionVersion,
    })
    .where(eq(accounts.id, current.id));
  return 'updated';
}
