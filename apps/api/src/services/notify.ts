import { accounts, emailOutbox, notifications } from '@veweb/db';
import { inArray } from 'drizzle-orm';
import type { Deps } from '../context';

export interface Note {
  title: string;
  body?: string;
  link?: string;
}

/**
 * Tells accounts about something: a message in their inbox on the site (with
 * the details) and, for those who keep email notices on, the neutral "news"
 * email (without them). `bulk` emails wait behind everything else.
 */
export async function notify(
  deps: Pick<Deps, 'db'>,
  accountIds: (string | null | undefined)[],
  note: Note,
  bulk = false,
): Promise<number> {
  const ids = [...new Set(accountIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return 0;
  await deps.db
    .insert(notifications)
    .values(
      ids.map((accountId) => ({
        accountId,
        title: note.title,
        body: note.body ?? '',
        link: note.link ?? null,
      })),
    );
  const rows = await deps.db.select().from(accounts).where(inArray(accounts.id, ids));
  const to = rows.filter((a) => a.email && a.emailNotifications && a.status === 'active');
  if (to.length > 0) {
    await deps.db
      .insert(emailOutbox)
      .values(to.map((a) => ({ toEmail: a.email ?? '', template: 'news', priority: bulk ? 5 : 1 })));
  }
  return ids.length;
}
