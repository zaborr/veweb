import { accounts, sessions } from '@veweb/db';
import { and, eq, gt, lt } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AppEnv, Deps } from '../context';
import { hashToken, randomToken } from '../lib/crypto';
import { ApiError } from '../lib/errors';

const DAY = 24 * 60 * 60 * 1000;
/** Customers stay signed in for a month; admin sessions last a working day. */
export const SESSION_TTL = { customer: 30 * DAY, elevated: 12 * 60 * 60 * 1000 };
/** lastSeenAt is written at most this often. */
const TOUCH_EVERY = 5 * 60 * 1000;

/** `__Host-` binds the cookie to this exact host over HTTPS (production). */
export function cookieName(deps: Deps): string {
  return deps.config.NODE_ENV === 'production' ? '__Host-veweb' : 'veweb_session';
}

/** Opens a session for the account and sets its cookie. */
export async function startSession(
  c: Context<AppEnv>,
  account: { id: string; sessionVersion: number },
  elevated = false,
): Promise<void> {
  const deps = c.get('deps');
  const token = randomToken();
  const ttl = elevated ? SESSION_TTL.elevated : SESSION_TTL.customer;
  const now = deps.now();
  await deps.db.insert(sessions).values({
    tokenHash: hashToken(token),
    accountId: account.id,
    sessionVersion: account.sessionVersion,
    elevated,
    userAgent: c.req.header('user-agent')?.slice(0, 200) ?? null,
    createdAt: now,
    lastSeenAt: now,
    expiresAt: new Date(now.getTime() + ttl),
  });
  setCookie(c, cookieName(deps), token, {
    path: '/',
    httpOnly: true,
    secure: deps.config.NODE_ENV === 'production',
    sameSite: 'Lax',
    maxAge: Math.floor(ttl / 1000),
  });
}

export async function endSession(c: Context<AppEnv>): Promise<void> {
  const deps = c.get('deps');
  const hash = c.get('sessionHash');
  if (hash) await deps.db.delete(sessions).where(eq(sessions.tokenHash, hash));
  deleteCookie(c, cookieName(deps), { path: '/', secure: deps.config.NODE_ENV === 'production' });
}

/** Swaps the current session for an admin one, after the app code. */
export async function elevateSession(c: Context<AppEnv>, account: { id: string; sessionVersion: number }) {
  const hash = c.get('sessionHash');
  if (hash) await c.get('deps').db.delete(sessions).where(eq(sessions.tokenHash, hash));
  await startSession(c, account, true);
}

/** Closes every session of an account (password changed, account blocked). */
export async function endAllSessions(deps: Deps, accountId: string): Promise<void> {
  await deps.db.delete(sessions).where(eq(sessions.accountId, accountId));
}

/** Reads the session cookie and puts the account (or null) on the request. */
export const loadSession: MiddlewareHandler<AppEnv> = async (c, next) => {
  const deps = c.get('deps');
  c.set('account', null);
  c.set('sessionHash', null);
  c.set('elevated', false);
  const token = getCookie(c, cookieName(deps));
  if (token) {
    const now = deps.now();
    const tokenHash = hashToken(token);
    const [row] = await deps.db
      .select({ session: sessions, account: accounts })
      .from(sessions)
      .innerJoin(accounts, eq(accounts.id, sessions.accountId))
      .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
      .limit(1);
    const valid =
      row && row.account.status !== 'blocked' && row.session.sessionVersion === row.account.sessionVersion;
    if (valid) {
      c.set('account', row.account);
      c.set('sessionHash', tokenHash);
      c.set('elevated', row.session.elevated);
      if (now.getTime() - row.session.lastSeenAt.getTime() > TOUCH_EVERY) {
        await deps.db.update(sessions).set({ lastSeenAt: now }).where(eq(sessions.tokenHash, tokenHash));
      }
    } else if (row) {
      await deps.db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
    }
  }
  await next();
};

/** The signed-in account, or a 401. */
export function requireAccount(c: Context<AppEnv>) {
  const account = c.get('account');
  if (!account) throw ApiError.unauthorized();
  return account;
}

/** Removes sessions past their end; run by the worker. */
export async function deleteExpiredSessions(deps: Deps): Promise<void> {
  await deps.db.delete(sessions).where(lt(sessions.expiresAt, deps.now()));
}
