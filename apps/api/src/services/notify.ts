import { render, isLang, type Msg } from '@veweb/domain';
import { accounts, emailOutbox, gbAdmins, notifications } from '@veweb/db';
import { eq, inArray } from 'drizzle-orm';
import type { Deps } from '../context';

/** A plain string is shown as written (an organiser's message); a Msg in each person's language. */
export interface Note {
  title: string | Msg;
  body?: string | Msg;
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
  const rows = await deps.db.select().from(accounts).where(inArray(accounts.id, ids));
  if (rows.length === 0) return 0;
  await deps.db.insert(notifications).values(
    rows.map((account) => {
      const lang = isLang(account.language) ? account.language : 'es';
      return {
        accountId: account.id,
        title: render(lang, note.title),
        body: render(lang, note.body ?? ''),
        link: note.link ?? null,
      };
    }),
  );
  const to = rows.filter((a) => a.email && a.emailNotifications && a.status === 'active');
  if (to.length > 0) {
    await deps.db
      .insert(emailOutbox)
      .values(to.map((a) => ({ toEmail: a.email ?? '', template: 'news', priority: bulk ? 5 : 1 })));
  }
  return rows.length;
}

/** Everyone who runs a GB: its admins and every superadmin. */
export async function gbManagers(deps: Pick<Deps, 'db'>, gbId: string): Promise<string[]> {
  const [admins, supers] = await Promise.all([
    deps.db.select({ id: gbAdmins.accountId }).from(gbAdmins).where(eq(gbAdmins.gbId, gbId)),
    deps.db.select({ id: accounts.id }).from(accounts).where(eq(accounts.isSuperadmin, true)),
  ]);
  return [...new Set([...admins, ...supers].map((r) => r.id))];
}
