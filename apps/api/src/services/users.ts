import { accessEntries, accounts, emailTokens, gbAdmins, gbs, orders } from '@veweb/db';
import { and, count, desc, eq, ilike, ne, or, sql } from 'drizzle-orm';
import { endAllSessions } from '../auth/session';
import type { Account, Deps } from '../context';
import { hashToken, randomToken } from '../lib/crypto';
import { ApiError } from '../lib/errors';
import { checkPassword, hashPassword, passwordProblem } from '../lib/password';

/** User management for superadmins. The root administrator never appears. */

const PAGE = 50;
const RESET_LINK_TTL = 24 * 60 * 60 * 1000;

export type UserFilter = 'all' | 'active' | 'blocked' | 'claimable' | 'admins';

export async function listUsers(deps: Deps, query: string, filter: UserFilter, page: number) {
  const q = query
    .trim()
    .toLowerCase()
    .replace(/[%_\\]/g, '');
  const where = and(
    eq(accounts.isRoot, false),
    q ? or(ilike(accounts.email, `%${q}%`), ilike(accounts.legacyUsername, `%${q}%`)) : undefined,
    filter === 'active' || filter === 'blocked' || filter === 'claimable'
      ? eq(accounts.status, filter)
      : undefined,
    filter === 'admins'
      ? or(
          eq(accounts.isSuperadmin, true),
          sql`exists (select 1 from ${gbAdmins} where ${gbAdmins.accountId} = ${accounts.id})`,
        )
      : undefined,
  );
  const [total] = await deps.db.select({ n: count() }).from(accounts).where(where);
  const rows = await deps.db
    .select({
      id: accounts.id,
      email: accounts.email,
      legacyUsername: accounts.legacyUsername,
      status: accounts.status,
      isSuperadmin: accounts.isSuperadmin,
      gbAdmin: sql<boolean>`exists (select 1 from ${gbAdmins} where ${gbAdmins.accountId} = ${accounts.id})`,
      orders: sql<number>`(select count(*)::int from ${orders} where ${orders.accountId} = ${accounts.id})`,
      createdAt: accounts.createdAt,
      lastSignInAt: accounts.lastSignInAt,
    })
    .from(accounts)
    .where(where)
    .orderBy(desc(accounts.createdAt))
    .limit(PAGE)
    .offset(Math.max(0, page - 1) * PAGE);
  return { users: rows, total: total?.n ?? 0, pageSize: PAGE };
}

async function target(deps: Deps, id: string): Promise<Account> {
  const [row] = await deps.db
    .select()
    .from(accounts)
    .where(and(eq(accounts.id, id), eq(accounts.isRoot, false)));
  if (!row) throw ApiError.notFound('Este usuario no existe.');
  return row;
}

export async function userDetail(deps: Deps, id: string) {
  const user = await target(deps, id);
  const adminOf = await deps.db
    .select({ id: gbs.id, name: gbs.name })
    .from(gbAdmins)
    .innerJoin(gbs, eq(gbs.id, gbAdmins.gbId))
    .where(eq(gbAdmins.accountId, id));
  const lists = await deps.db
    .select({ id: accessEntries.id, kind: accessEntries.kind, gbId: accessEntries.gbId, gbName: gbs.name })
    .from(accessEntries)
    .leftJoin(gbs, eq(gbs.id, accessEntries.gbId))
    .where(eq(accessEntries.accountId, id));
  const recent = await deps.db
    .select({
      id: orders.id,
      number: orders.number,
      gbId: orders.gbId,
      gbName: gbs.name,
      status: orders.status,
      totalCents: orders.totalCents,
      paidCents: orders.paidCents,
      currency: orders.currency,
      createdAt: orders.createdAt,
    })
    .from(orders)
    .innerJoin(gbs, eq(gbs.id, orders.gbId))
    .where(eq(orders.accountId, id))
    .orderBy(desc(orders.createdAt))
    .limit(50);
  return {
    user: {
      id: user.id,
      email: user.email,
      emailVerified: user.emailVerifiedAt !== null,
      legacyUsername: user.legacyUsername,
      status: user.status,
      isSuperadmin: user.isSuperadmin,
      hasTotp: user.totpSecret !== null,
      lockedUntil: user.lockedUntil,
      createdAt: user.createdAt,
      lastSignInAt: user.lastSignInAt,
    },
    adminOf,
    lists,
    orders: recent.map((o) => ({ ...o, number: Number(o.number) })),
  };
}

/** Blocks an account: it cannot sign in and every open session ends. */
export async function setBlocked(deps: Deps, actor: Account, id: string, blocked: boolean) {
  const user = await target(deps, id);
  if (user.id === actor.id) throw ApiError.badRequest('self', 'No puedes bloquear tu propia cuenta.');
  const status = blocked ? 'blocked' : user.email ? 'active' : 'claimable';
  await deps.db
    .update(accounts)
    .set({
      status,
      lockedUntil: null,
      failedSignIns: 0,
      ...(blocked ? { sessionVersion: sql`${accounts.sessionVersion} + 1` } : {}),
    })
    .where(eq(accounts.id, user.id));
  if (blocked) await endAllSessions(deps, user.id);
  return status;
}

/**
 * A link to choose a new password, for an admin to pass on (when the email
 * does not arrive, say). Valid 24 hours, once.
 */
export async function resetLinkFor(deps: Deps, id: string): Promise<string> {
  const user = await target(deps, id);
  if (user.status !== 'active' || !user.email) {
    throw ApiError.badRequest(
      'no_reset',
      user.status === 'claimable'
        ? 'Esta cuenta aún no tiene correo: entrégala con un enlace de Invitaciones.'
        : 'La cuenta está bloqueada.',
    );
  }
  const token = randomToken();
  await deps.db.insert(emailTokens).values({
    accountId: user.id,
    purpose: 'reset_password',
    tokenHash: hashToken(token),
    expiresAt: new Date(deps.now().getTime() + RESET_LINK_TTL),
  });
  return `${deps.config.PUBLIC_URL}/nueva-contrasena?codigo=${encodeURIComponent(token)}`;
}

export async function signOutEverywhere(deps: Deps, id: string) {
  const user = await target(deps, id);
  await deps.db
    .update(accounts)
    .set({ sessionVersion: sql`${accounts.sessionVersion} + 1` })
    .where(eq(accounts.id, user.id));
  await endAllSessions(deps, user.id);
}

/** Removes the authenticator app, so the admin sets it up again at the next sign-in. */
export async function resetTotp(deps: Deps, id: string) {
  const user = await target(deps, id);
  await deps.db
    .update(accounts)
    .set({
      totpSecret: null,
      totpPendingSecret: null,
      recoveryCodes: [],
      sessionVersion: sql`${accounts.sessionVersion} + 1`,
    })
    .where(eq(accounts.id, user.id));
  await endAllSessions(deps, user.id);
}

/** The signed-in person changes their password; other browsers are signed out. */
export async function changePassword(deps: Deps, account: Account, current: string, next: string) {
  if (account.isRoot) {
    throw ApiError.badRequest(
      'root',
      'La contraseña del administrador raíz se cambia en el .env del servidor.',
    );
  }
  const check = await checkPassword(current, account.passwordHash);
  if (!check.ok) {
    throw ApiError.badRequest('bad_password', 'La contraseña actual no es correcta.', {
      current: 'La contraseña actual no es correcta.',
    });
  }
  const problem = passwordProblem(next, account.email);
  if (problem) throw ApiError.badRequest('weak_password', problem, { password: problem });
  const [row] = await deps.db
    .update(accounts)
    .set({ passwordHash: await hashPassword(next), sessionVersion: sql`${accounts.sessionVersion} + 1` })
    .where(and(eq(accounts.id, account.id), ne(accounts.isRoot, true)))
    .returning();
  if (!row) throw new Error('Account vanished');
  await endAllSessions(deps, account.id);
  return row;
}
