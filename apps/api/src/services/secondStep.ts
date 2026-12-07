import { accounts } from '@veweb/db';
import { eq } from 'drizzle-orm';
import type { Account, Deps } from '../context';
import { decryptText, encryptText, hashToken } from '../lib/crypto';
import { ApiError } from '../lib/errors';
import { administersAnyGb } from './gbs';
import { matchTotp, newRecoveryCodes, newTotpSecret, normalizeRecoveryCode, otpauthUrl } from '../lib/totp';

/** Admins (superadmins and GB admins) sign in with a code too. */
export async function isAdmin(deps: Deps, account: Account): Promise<boolean> {
  return account.isSuperadmin || account.isOrganizer || (await administersAnyGb(deps, account.id));
}

/** What has to happen after the password: nothing, the app code, or setting it up. */
export async function secondStepFor(deps: Deps, account: Account): Promise<'none' | 'code' | 'setup'> {
  if (!(await isAdmin(deps, account))) return account.totpSecret ? 'code' : 'none';
  return account.totpSecret ? 'code' : 'setup';
}

/** Starts linking an authenticator app: a new secret, pending until confirmed. */
export async function startTotpSetup(deps: Deps, account: Account) {
  if (account.isRoot) {
    throw ApiError.forbidden('root', 'El código del administrador raíz se cambia en el servidor.');
  }
  const secret = newTotpSecret();
  await deps.db
    .update(accounts)
    .set({ totpPendingSecret: encryptText(deps.dataKey, secret) })
    .where(eq(accounts.id, account.id));
  return { secret, otpauthUrl: otpauthUrl(secret, account.email ?? account.id) };
}

const BAD_CODE = 'El código no es correcto o ya se ha usado. Escribe el que muestra ahora la app.';

/** Confirms the app with its first code; returns the recovery codes, shown once. */
export async function confirmTotpSetup(deps: Deps, account: Account, code: string): Promise<string[]> {
  if (!account.totpPendingSecret) {
    throw ApiError.badRequest('no_setup', 'Primero pulsa «Configurar la app» para ver el código QR.');
  }
  const secret = decryptText(deps.dataKey, account.totpPendingSecret);
  const step = matchTotp(secret, code, deps.now(), 0);
  if (step === null) throw ApiError.badRequest('bad_code', BAD_CODE, { code: BAD_CODE });
  const codes = newRecoveryCodes();
  await deps.db
    .update(accounts)
    .set({
      totpSecret: account.totpPendingSecret,
      totpPendingSecret: null,
      totpLastStep: step,
      recoveryCodes: codes.map((c) => hashToken(normalizeRecoveryCode(c))),
    })
    .where(eq(accounts.id, account.id));
  return codes;
}

/**
 * Checks the code of the app, or one recovery code (which then stops
 * working). Throws when neither matches.
 */
export async function checkSecondStep(deps: Deps, account: Account, code: string): Promise<void> {
  if (!account.totpSecret) throw ApiError.badRequest('no_totp', 'Esta cuenta no tiene la app configurada.');
  const now = deps.now();
  if (account.lockedUntil && account.lockedUntil > now) {
    throw ApiError.tooMany((account.lockedUntil.getTime() - now.getTime()) / 1000);
  }
  const secret = decryptText(deps.dataKey, account.totpSecret);
  const step = matchTotp(secret, code, now, account.totpLastStep);
  if (step !== null) {
    await deps.db.update(accounts).set({ totpLastStep: step }).where(eq(accounts.id, account.id));
    return;
  }
  const recovery = hashToken(normalizeRecoveryCode(code));
  if (account.recoveryCodes.includes(recovery)) {
    await deps.db
      .update(accounts)
      .set({ recoveryCodes: account.recoveryCodes.filter((c) => c !== recovery) })
      .where(eq(accounts.id, account.id));
    return;
  }
  // A wrong code counts like a wrong password.
  const failed = account.failedSignIns + 1;
  await deps.db
    .update(accounts)
    .set(
      failed >= 5
        ? { failedSignIns: 0, lockedUntil: new Date(now.getTime() + 15 * 60 * 1000) }
        : { failedSignIns: failed },
    )
    .where(eq(accounts.id, account.id));
  throw ApiError.badRequest('bad_code', BAD_CODE, { code: BAD_CODE });
}
