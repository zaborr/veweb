import { loadConfig, type Config } from '@veweb/config';
import { createDb, createPool, emailOutbox } from '@veweb/db';
import { desc, eq } from 'drizzle-orm';
import { afterAll, beforeEach } from 'vitest';
import { createApp } from '../app';
import type { Deps } from '../context';
import { dataKey } from '../lib/crypto';
import { RateLimiter } from '../lib/rateLimit';

// Responses are read loosely in tests.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
export const PUBLIC_URL = 'http://veweb.test';

/**
 * A real API on the test database, emptied before each test. Call it at the
 * top of a `describe.skipIf(!TEST_DATABASE_URL)` block.
 */
export function useTestApi(overrides: Partial<Config> = {}) {
  const pool = createPool(TEST_DATABASE_URL ?? 'postgres://localhost/none', 2);
  const config = {
    ...loadConfig({ PUBLIC_URL, DATABASE_URL: TEST_DATABASE_URL, NODE_ENV: 'test' }),
    ...overrides,
  };
  let clock = new Date('2026-12-01T10:00:00Z');
  const deps: Deps = {
    db: createDb(pool),
    config,
    dataKey: dataKey(undefined),
    limiter: new RateLimiter(),
    now: () => clock,
  };
  const app = createApp(deps);

  beforeEach(async () => {
    clock = new Date('2026-12-01T10:00:00Z');
    deps.limiter.reset();
    const { rows } = await pool.query<{ tablename: string }>(
      "select tablename from pg_tables where schemaname = 'public'",
    );
    const tables = rows.map((r) => `"${r.tablename}"`).join(', ');
    if (tables) await pool.query(`truncate ${tables} restart identity cascade`);
    await pool.query('insert into platform_settings (id) values (1) on conflict do nothing');
  });

  afterAll(async () => {
    await pool.end();
  });

  return {
    deps,
    app,
    pool,
    /** Moves the test clock forward. */
    advance(ms: number) {
      clock = new Date(clock.getTime() + ms);
    },
    /** A browser: keeps the session cookie between calls. */
    browser() {
      let cookie = '';
      return {
        async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
          const res = await app.request(path, {
            method,
            headers: {
              ...(method === 'GET' ? {} : { 'x-veweb': '1', origin: PUBLIC_URL }),
              ...(body === undefined ? {} : { 'content-type': 'application/json' }),
              ...(cookie ? { cookie } : {}),
              ...headers,
            },
            body: body === undefined ? undefined : JSON.stringify(body),
          });
          const setCookie = res.headers.getSetCookie().at(-1);
          if (setCookie) {
            const pair = setCookie.split(';')[0] ?? '';
            cookie = pair.endsWith('=') ? '' : pair;
          }
          const text = await res.text();
          return { status: res.status, body: text ? (JSON.parse(text) as Json) : null };
        },
        get cookie() {
          return cookie;
        },
      };
    },
    /** The one-time code in the link of the last email of a kind to an address. */
    async lastLinkCode(to: string, template: string) {
      const [row] = await deps.db
        .select()
        .from(emailOutbox)
        .where(eq(emailOutbox.toEmail, to))
        .orderBy(desc(emailOutbox.id))
        .limit(10)
        .then((rows) => rows.filter((r) => r.template === template));
      const link = row?.params.link;
      return link ? new URL(link).searchParams.get('codigo') : null;
    },
  };
}
