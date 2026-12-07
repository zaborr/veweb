import type { Context } from 'hono';
import type { AppEnv } from '../context';
import { ApiError } from '../lib/errors';
import { requireAccount } from './session';

const SECOND_STEP = 'Para entrar en la administración escribe el código de tu app.';

/** A superadmin whose session passed the app code. */
export function requireSuperadmin(c: Context<AppEnv>) {
  const account = requireAccount(c);
  if (!account.isSuperadmin)
    throw ApiError.forbidden('not_superadmin', 'Esta parte es solo para superadmins.');
  if (!c.get('elevated')) throw ApiError.forbidden('second_step', SECOND_STEP);
  return account;
}

/** Someone who may create GBs (superadmin or organiser), past the app code. */
export function requireCreator(c: Context<AppEnv>) {
  const account = requireElevated(c);
  if (!account.isSuperadmin && !account.isOrganizer)
    throw ApiError.forbidden('not_organizer', 'Solo los organizadores y superadmins pueden crear GB.');
  return account;
}

/** Any account whose session passed the app code (GB admin pages check the GB too). */
export function requireElevated(c: Context<AppEnv>) {
  const account = requireAccount(c);
  if (!c.get('elevated')) throw ApiError.forbidden('second_step', SECOND_STEP);
  return account;
}
