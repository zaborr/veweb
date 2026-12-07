import type { Lang } from '@veweb/domain';
import { accounts, emailTokens, invitations, platformSettings } from '@veweb/db';
import { and, eq, gt, isNull, or, sql } from 'drizzle-orm';
import type { Account, Deps } from '../context';
import { hashToken, randomToken } from '../lib/crypto';
import { ApiError } from '../lib/errors';
import { checkPassword, hashPassword, passwordProblem } from '../lib/password';
import { endAllSessions } from '../auth/session';
import { queueEmail } from './outbox';

const HOUR = 60 * 60 * 1000;
const VERIFY_TTL = 24 * HOUR;
const RESET_TTL = HOUR;
/** Five wrong passwords in a row lock the account for a quarter of an hour. */
const MAX_FAILED = 5;
const LOCK_MS = 15 * 60 * 1000;

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

export async function registrationMode(deps: Deps): Promise<'open' | 'invite'> {
  const [row] = await deps.db.select().from(platformSettings).where(eq(platformSettings.id, 1));
  return row?.registrationMode ?? deps.config.REGISTRATION_MODE;
}

type Invitation = typeof invitations.$inferSelect;

/** The invitation behind a code, if it can still be used. */
export async function usableInvitation(deps: Deps, code: string | undefined): Promise<Invitation | null> {
  if (!code) return null;
  const now = deps.now();
  const [row] = await deps.db
    .select()
    .from(invitations)
    .where(
      and(
        eq(invitations.codeHash, hashToken(code)),
        isNull(invitations.revokedAt),
        or(isNull(invitations.expiresAt), gt(invitations.expiresAt, now)),
        sql`${invitations.uses} < ${invitations.maxUses}`,
      ),
    );
  return row ?? null;
}

async function sendVerification(deps: Deps, account: { id: string; email: string }): Promise<void> {
  const token = randomToken();
  await deps.db.insert(emailTokens).values({
    accountId: account.id,
    purpose: 'verify_email',
    tokenHash: hashToken(token),
    expiresAt: new Date(deps.now().getTime() + VERIFY_TTL),
  });
  await queueEmail(deps, account.email, 'verify_email', {
    link: `${deps.config.PUBLIC_URL}/verificar?codigo=${encodeURIComponent(token)}`,
  });
}

export interface SignUpInput {
  email: string;
  password: string;
  invitation?: string | undefined;
  /** The language the web was showing: emails and notices go out in it. */
  language?: Lang | undefined;
}

/**
 * Creates an account. In "invite" mode a usable invitation is required; an
 * invitation tied to a bot account hands that account over instead of
 * creating a new one.
 */
export async function signUp(deps: Deps, input: SignUpInput): Promise<Account> {
  const email = normalizeEmail(input.email);
  const problem = passwordProblem(input.password, email);
  if (problem) throw ApiError.badRequest('weak_password', problem, { password: problem });

  const mode = await registrationMode(deps);
  const invitation = await usableInvitation(deps, input.invitation);
  if (input.invitation && !invitation) {
    throw ApiError.badRequest(
      'bad_invitation',
      'La invitación no vale: puede que haya caducado o ya se haya usado.',
    );
  }
  if (mode === 'invite' && !invitation) {
    throw ApiError.forbidden(
      'registration_closed',
      'Ahora mismo solo se puede crear una cuenta con invitación.',
    );
  }
  if (invitation?.kind === 'personal' && invitation.email && invitation.email !== email) {
    throw ApiError.badRequest(
      'invitation_email',
      'Esta invitación es para otro correo. Usa el correo en el que la recibiste.',
      { email: 'Esta invitación es para otro correo.' },
    );
  }

  const [existing] = await deps.db
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.email, email));
  if (existing) {
    throw ApiError.conflict(
      'email_taken',
      'Ya hay una cuenta con este correo. Entra con él o recupera la contraseña.',
    );
  }

  const passwordHash = await hashPassword(input.password);
  const account = await deps.db.transaction(async (tx) => {
    if (invitation) {
      // Counted inside the transaction: two people cannot both take the last use.
      const taken = await tx
        .update(invitations)
        .set({ uses: sql`${invitations.uses} + 1` })
        .where(and(eq(invitations.id, invitation.id), sql`${invitations.uses} < ${invitations.maxUses}`))
        .returning({ id: invitations.id });
      if (taken.length === 0) {
        throw ApiError.badRequest('bad_invitation', 'La invitación ya se ha usado.');
      }
    }
    if (invitation?.claimAccountId) {
      const [claimed] = await tx
        .update(accounts)
        .set({
          email,
          passwordHash,
          status: 'active',
          ...(input.language ? { language: input.language } : {}),
        })
        .where(and(eq(accounts.id, invitation.claimAccountId), eq(accounts.status, 'claimable')))
        .returning();
      if (!claimed) throw ApiError.badRequest('bad_invitation', 'Esta cuenta ya se ha reclamado.');
      return claimed;
    }
    const [created] = await tx
      .insert(accounts)
      .values({ email, passwordHash, language: input.language ?? 'es' })
      .returning();
    if (!created) throw new Error('Account not created');
    return created;
  });

  await sendVerification(deps, { id: account.id, email });
  return account;
}

/**
 * A bot account signed in with its old username and password gives its email:
 * from then on it is an ordinary account, and the email must be confirmed.
 */
export async function claimWithEmail(deps: Deps, account: Account, rawEmail: string): Promise<Account> {
  if (account.status !== 'claimable') {
    throw ApiError.badRequest('not_claimable', 'Tu cuenta ya tiene correo.');
  }
  const email = normalizeEmail(rawEmail);
  const [taken] = await deps.db.select({ id: accounts.id }).from(accounts).where(eq(accounts.email, email));
  if (taken) {
    throw ApiError.badRequest('email_taken', 'Ya hay una cuenta con este correo. Usa otro.', {
      email: 'Ya hay una cuenta con este correo.',
    });
  }
  const [claimed] = await deps.db
    .update(accounts)
    .set({ email, status: 'active' })
    .where(and(eq(accounts.id, account.id), eq(accounts.status, 'claimable')))
    .returning();
  if (!claimed) throw ApiError.badRequest('not_claimable', 'Tu cuenta ya tiene correo.');
  await sendVerification(deps, { id: claimed.id, email });
  return claimed;
}

/** Confirms the email of the account behind a one-time link. */
export async function verifyEmail(deps: Deps, token: string): Promise<void> {
  const now = deps.now();
  const [row] = await deps.db
    .update(emailTokens)
    .set({ usedAt: now })
    .where(
      and(
        eq(emailTokens.tokenHash, hashToken(token)),
        eq(emailTokens.purpose, 'verify_email'),
        isNull(emailTokens.usedAt),
        gt(emailTokens.expiresAt, now),
      ),
    )
    .returning({ accountId: emailTokens.accountId });
  if (!row) {
    throw ApiError.badRequest(
      'bad_link',
      'Este enlace ya no vale. Entra en tu cuenta y pide otro correo de confirmación.',
    );
  }
  await deps.db.update(accounts).set({ emailVerifiedAt: now }).where(eq(accounts.id, row.accountId));
}

export async function resendVerification(deps: Deps, account: Account): Promise<void> {
  if (account.emailVerifiedAt || !account.email) return;
  await sendVerification(deps, { id: account.id, email: account.email });
}

const BAD_SIGN_IN = 'El correo o la contraseña no son correctos.';

/**
 * Checks email (or old bot username) and password. The answer never says
 * whether the account exists. Five failures in a row lock it for a while.
 */
export async function signIn(deps: Deps, identifier: string, password: string): Promise<Account> {
  const key = normalizeEmail(identifier);
  const [account] = await deps.db
    .select()
    .from(accounts)
    .where(or(eq(accounts.email, key), eq(accounts.legacyUsername, key)))
    .limit(1);
  const now = deps.now();
  if (!account || account.status === 'blocked') {
    // Same work as a real check, so timing does not reveal the account.
    await checkPassword(password, '$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHQ$aW52YWxpZGludmFsaWRpbnZhbGlk');
    throw ApiError.badRequest('bad_sign_in', BAD_SIGN_IN);
  }
  if (account.lockedUntil && account.lockedUntil > now) {
    throw ApiError.tooMany((account.lockedUntil.getTime() - now.getTime()) / 1000);
  }
  const check = await checkPassword(password, account.passwordHash);
  if (!check.ok) {
    const failed = account.failedSignIns + 1;
    await deps.db
      .update(accounts)
      .set(
        failed >= MAX_FAILED
          ? { failedSignIns: 0, lockedUntil: new Date(now.getTime() + LOCK_MS) }
          : { failedSignIns: failed },
      )
      .where(eq(accounts.id, account.id));
    throw ApiError.badRequest('bad_sign_in', BAD_SIGN_IN);
  }
  const [updated] = await deps.db
    .update(accounts)
    .set({
      failedSignIns: 0,
      lockedUntil: null,
      lastSignInAt: now,
      ...(check.needsRehash ? { passwordHash: await hashPassword(password) } : {}),
    })
    .where(eq(accounts.id, account.id))
    .returning();
  return updated ?? account;
}

/** Sends a reset link when the account exists. Same answer either way. */
export async function forgotPassword(deps: Deps, rawEmail: string): Promise<void> {
  const email = normalizeEmail(rawEmail);
  const [account] = await deps.db.select().from(accounts).where(eq(accounts.email, email));
  // The root administrator changes its password only in the server's .env.
  if (!account || account.isRoot || account.status !== 'active') return;
  const token = randomToken();
  await deps.db.insert(emailTokens).values({
    accountId: account.id,
    purpose: 'reset_password',
    tokenHash: hashToken(token),
    expiresAt: new Date(deps.now().getTime() + RESET_TTL),
  });
  await queueEmail(deps, email, 'reset_password', {
    link: `${deps.config.PUBLIC_URL}/nueva-contrasena?codigo=${encodeURIComponent(token)}`,
  });
}

/** Sets a new password from a reset link and signs out every other browser. */
export async function resetPassword(deps: Deps, token: string, password: string): Promise<Account> {
  const now = deps.now();
  const [link] = await deps.db
    .select({ token: emailTokens, account: accounts })
    .from(emailTokens)
    .innerJoin(accounts, eq(accounts.id, emailTokens.accountId))
    .where(
      and(
        eq(emailTokens.tokenHash, hashToken(token)),
        eq(emailTokens.purpose, 'reset_password'),
        isNull(emailTokens.usedAt),
        gt(emailTokens.expiresAt, now),
      ),
    );
  if (!link || link.account.isRoot) {
    throw ApiError.badRequest(
      'bad_link',
      'Este enlace ya no vale. Pide otro desde «He olvidado mi contraseña».',
    );
  }
  const problem = passwordProblem(password, link.account.email);
  if (problem) throw ApiError.badRequest('weak_password', problem, { password: problem });

  const passwordHash = await hashPassword(password);
  const updated = await deps.db.transaction(async (tx) => {
    await tx.update(emailTokens).set({ usedAt: now }).where(eq(emailTokens.id, link.token.id));
    const [row] = await tx
      .update(accounts)
      .set({
        passwordHash,
        sessionVersion: sql`${accounts.sessionVersion} + 1`,
        failedSignIns: 0,
        lockedUntil: null,
        // Opening the link proves the address is theirs.
        emailVerifiedAt: link.account.emailVerifiedAt ?? now,
      })
      .where(eq(accounts.id, link.account.id))
      .returning();
    return row;
  });
  if (!updated) throw new Error('Account vanished');
  await endAllSessions(deps, updated.id);
  if (updated.email) await queueEmail(deps, updated.email, 'password_changed');
  return updated;
}

/** What the browser may know about the signed-in account. */
export function publicAccount(account: Account) {
  return {
    id: account.id,
    email: account.email,
    emailVerified: account.emailVerifiedAt !== null,
    needsEmail: account.email === null,
    isSuperadmin: account.isSuperadmin,
    isOrganizer: account.isOrganizer,
    isRoot: account.isRoot,
    hasTotp: account.totpSecret !== null,
    securityPhrase: account.securityPhrase,
    emailNotifications: account.emailNotifications,
    language: account.language,
  };
}
