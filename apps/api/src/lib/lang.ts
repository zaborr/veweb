import { isLang, langFromHeader, type Lang } from '@veweb/domain';
import type { Context } from 'hono';
import type { AppEnv } from '../context';

/**
 * The language to answer in: the one the web is showing (X-Lang), else the
 * account's, else the browser's, else Spanish.
 */
export function requestLang(c: Context<AppEnv>): Lang {
  const header = c.req.header('x-lang');
  if (isLang(header)) return header;
  const account = c.get('account');
  if (account && isLang(account.language)) return account.language;
  return langFromHeader(c.req.header('accept-language')) ?? 'es';
}
