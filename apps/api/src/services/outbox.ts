import { emailOutbox } from '@veweb/db';
import type { Deps } from '../context';

/**
 * Kinds of email. The texts (in the worker) carry no order or account data:
 * they say there is news and link to the site.
 */
export type EmailTemplate = 'verify_email' | 'reset_password' | 'password_changed' | 'news' | 'admin_tasks';

const PRIORITY: Record<EmailTemplate, number> = {
  verify_email: 0,
  reset_password: 0,
  password_changed: 0,
  news: 1,
  admin_tasks: 2,
};

/** Queues an email; the worker sends it within the daily limit. */
export async function queueEmail(
  deps: Pick<Deps, 'db'>,
  toEmail: string,
  template: EmailTemplate,
  params: Record<string, string> = {},
): Promise<void> {
  await deps.db.insert(emailOutbox).values({ toEmail, template, params, priority: PRIORITY[template] });
}
