import { createDb, createPool, emailOutbox, sessions, accounts } from '@veweb/db';
import type { MailTransport, RenderedEmail } from '@veweb/mail';
import { asc } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { cleanUp } from './cleanup';
import { sendDueEmails } from './outbox';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('email outbox', () => {
  const pool = createPool(url ?? '', 2);
  const db = createDb(pool);
  let clock = new Date('2026-12-01T10:00:00Z');
  let outbox: { to: string; email: RenderedEmail }[] = [];
  let failNext = 0;
  const transport: MailTransport = {
    async send(to, email) {
      if (failNext > 0) {
        failNext -= 1;
        throw new Error('SMTP down');
      }
      outbox.push({ to, email });
    },
  };
  const run = (dailyLimit = 300) =>
    sendDueEmails({
      db,
      transport,
      site: { name: 'veweb', url: 'https://veweb.example' },
      dailyLimit,
      now: () => clock,
    });

  beforeEach(async () => {
    clock = new Date('2026-12-01T10:00:00Z');
    outbox = [];
    failNext = 0;
    await pool.query('truncate email_outbox, sessions, accounts restart identity cascade');
  });

  afterAll(async () => {
    await pool.end();
  });

  async function queue(template: string, priority: number, params: Record<string, string> = {}) {
    await db
      .insert(emailOutbox)
      .values({ toEmail: 'ana@example.com', template, priority, params, sendAfter: clock });
  }

  it('sends urgent emails first and forgets the one-time link once sent', async () => {
    await queue('news', 1);
    await queue('verify_email', 0, { link: 'https://veweb.example/verificar?codigo=abc' });
    expect(await run()).toMatchObject({ sent: 2, failed: 0 });
    expect(outbox.map((o) => o.email.subject)).toEqual(['Confirma tu correo', 'Tienes una novedad en veweb']);
    const rows = await db.select().from(emailOutbox).orderBy(asc(emailOutbox.id));
    expect(rows.every((r) => r.status === 'sent' && Object.keys(r.params).length === 0)).toBe(true);
  });

  it('stops at the daily limit and goes on the next day', async () => {
    for (let i = 0; i < 5; i += 1) await queue('news', 5);
    expect((await run(3)).sent).toBe(3);
    expect((await run(3)).sent).toBe(0);
    clock = new Date('2026-12-02T00:05:00Z');
    expect((await run(3)).sent).toBe(2);
  });

  it('retries a failed send later, and gives up after five tries', async () => {
    await queue('news', 1);
    failNext = 1;
    expect(await run()).toMatchObject({ sent: 0, failed: 1 });
    expect(await run()).toMatchObject({ sent: 0, failed: 0 });
    clock = new Date(clock.getTime() + 3 * 60_000);
    expect((await run()).sent).toBe(1);

    await queue('news', 1);
    failNext = 99;
    for (let i = 0; i < 6; i += 1) {
      await run();
      clock = new Date(clock.getTime() + 60 * 60_000);
    }
    const [, last] = await db.select().from(emailOutbox).orderBy(asc(emailOutbox.id));
    expect(last).toMatchObject({ status: 'failed', attempts: 5, lastError: 'SMTP down' });
  });

  it('fails an email whose template does not exist without retrying', async () => {
    await queue('nonsense', 1);
    expect((await run()).failed).toBe(1);
    const [row] = await db.select().from(emailOutbox);
    expect(row?.status).toBe('failed');
  });

  it('cleans up ended sessions and old emails', async () => {
    const [account] = await db.insert(accounts).values({ email: 'ana@example.com' }).returning();
    await db.insert(sessions).values([
      {
        tokenHash: 'old',
        accountId: account?.id ?? '',
        sessionVersion: 1,
        expiresAt: new Date('2026-11-30'),
      },
      {
        tokenHash: 'live',
        accountId: account?.id ?? '',
        sessionVersion: 1,
        expiresAt: new Date('2026-12-30'),
      },
    ]);
    await db
      .insert(emailOutbox)
      .values({ toEmail: 'a@b.c', template: 'news', status: 'sent', createdAt: new Date('2026-10-01') });
    await cleanUp(db, clock);
    expect((await db.select().from(sessions)).map((s) => s.tokenHash)).toEqual(['live']);
    expect(await db.select().from(emailOutbox)).toHaveLength(0);
  });
});
