import { accounts, emailOutbox, type Database } from '@veweb/db';
import {
  MAIL_LANGS,
  renderEmail,
  type MailLang,
  type MailTransport,
  type TemplateName,
  TEMPLATE_NAMES,
} from '@veweb/mail';
import { and, asc, count, eq, gte, inArray, lte, sql } from 'drizzle-orm';

export interface OutboxDeps {
  db: Database;
  transport: MailTransport;
  site: { name: string; url: string };
  /** Most emails sent per UTC day (Brevo's free plan: 300). */
  dailyLimit: number;
  now: () => Date;
}

const BATCH = 20;
const MAX_ATTEMPTS = 5;
/** A claimed email is not picked again for this long, should the worker die mid-send. */
const LEASE_MS = 10 * 60 * 1000;

const startOfUtcDay = (date: Date) =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));

const isTemplate = (name: string): name is TemplateName => (TEMPLATE_NAMES as string[]).includes(name);

/**
 * Sends the emails that are due, most urgent first (account emails before
 * news, news before bulk messages), never more than the daily limit. A failed
 * send is retried later with growing waits, up to five times.
 */
export async function sendDueEmails(
  deps: OutboxDeps,
): Promise<{ sent: number; failed: number; room: number }> {
  const now = deps.now();
  const [today] = await deps.db
    .select({ n: count() })
    .from(emailOutbox)
    .where(and(eq(emailOutbox.status, 'sent'), gte(emailOutbox.sentAt, startOfUtcDay(now))));
  const room = deps.dailyLimit - (today?.n ?? 0);
  if (room <= 0) return { sent: 0, failed: 0, room: 0 };

  const due = deps.db
    .select({ id: emailOutbox.id })
    .from(emailOutbox)
    .where(and(eq(emailOutbox.status, 'pending'), lte(emailOutbox.sendAfter, now)))
    .orderBy(asc(emailOutbox.priority), asc(emailOutbox.id))
    .limit(Math.min(room, BATCH))
    .for('update', { skipLocked: true });
  const claimed = await deps.db
    .update(emailOutbox)
    .set({ sendAfter: new Date(now.getTime() + LEASE_MS), attempts: sql`${emailOutbox.attempts} + 1` })
    .where(inArray(emailOutbox.id, due))
    .returning();
  claimed.sort((a, b) => a.priority - b.priority || a.id - b.id);

  // Each email in its account's language (Spanish for an address with no account).
  const emails = [...new Set(claimed.map((row) => row.toEmail))];
  const langs = new Map<string, MailLang>();
  if (emails.length > 0) {
    const rows = await deps.db
      .select({ email: accounts.email, language: accounts.language })
      .from(accounts)
      .where(inArray(accounts.email, emails));
    for (const row of rows) {
      if (row.email && (MAIL_LANGS as string[]).includes(row.language))
        langs.set(row.email, row.language as MailLang);
    }
  }

  let sent = 0;
  let failed = 0;
  for (const row of claimed) {
    try {
      if (!isTemplate(row.template)) throw new Error(`Unknown template ${row.template}`);
      const email = renderEmail(row.template, row.params, deps.site, langs.get(row.toEmail) ?? 'es');
      await deps.transport.send(row.toEmail, email);
      // Once sent, the one-time link is no longer kept.
      await deps.db
        .update(emailOutbox)
        .set({ status: 'sent', sentAt: deps.now(), params: {}, lastError: null })
        .where(eq(emailOutbox.id, row.id));
      sent += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 500) : 'unknown error';
      const giveUp = row.attempts >= MAX_ATTEMPTS || !isTemplate(row.template);
      await deps.db
        .update(emailOutbox)
        .set(
          giveUp
            ? { status: 'failed', lastError: message, params: {} }
            : { lastError: message, sendAfter: new Date(now.getTime() + 2 ** row.attempts * 60_000) },
        )
        .where(eq(emailOutbox.id, row.id));
      failed += 1;
    }
  }
  return { sent, failed, room: room - sent };
}
