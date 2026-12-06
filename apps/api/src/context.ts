import type { Config } from '@veweb/config';
import type { accounts, Database } from '@veweb/db';
import type { RateLimiter } from './lib/rateLimit';

export type Account = typeof accounts.$inferSelect;

/** What every request can reach. */
export interface Deps {
  db: Database;
  config: Config;
  /** 32-byte key for personal data (addresses, phones, TOTP secrets). */
  dataKey: Buffer;
  limiter: RateLimiter;
  now: () => Date;
}

export interface AppEnv {
  Variables: {
    deps: Deps;
    /** The signed-in account, or null. */
    account: Account | null;
    /** Hash of the current session token, to close it. */
    sessionHash: string | null;
    /** The session passed the TOTP step (admins). */
    elevated: boolean;
  };
}
