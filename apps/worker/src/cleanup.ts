import { emailOutbox, emailTokens, sessions, type Database } from '@veweb/db';
import { and, inArray, lt, or, isNotNull } from 'drizzle-orm';

const DAY = 24 * 60 * 60 * 1000;

/**
 * Removes what is no longer needed: ended sessions, used or expired one-time
 * links, and the record of emails older than 30 days.
 */
export async function cleanUp(db: Database, now: Date): Promise<void> {
  await db.delete(sessions).where(lt(sessions.expiresAt, now));
  await db
    .delete(emailTokens)
    .where(
      or(
        lt(emailTokens.expiresAt, new Date(now.getTime() - DAY)),
        and(isNotNull(emailTokens.usedAt), lt(emailTokens.usedAt, new Date(now.getTime() - DAY))),
      ),
    );
  await db
    .delete(emailOutbox)
    .where(
      and(
        inArray(emailOutbox.status, ['sent', 'failed']),
        lt(emailOutbox.createdAt, new Date(now.getTime() - 30 * DAY)),
      ),
    );
}
