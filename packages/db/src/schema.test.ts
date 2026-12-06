import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, createPool } from './client';
import { runMigrations } from './migrate';
import { accounts, platformSettings } from './schema';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('schema on Postgres', () => {
  const pool = createPool(url ?? '', 2);
  const db = createDb(pool);

  beforeAll(async () => {
    await pool.query(
      'drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public',
    );
    await runMigrations(url ?? '');
  });

  afterAll(async () => {
    await pool.end();
  });

  it('creates the settings row once', async () => {
    await runMigrations(url ?? '');
    const rows = await db.select().from(platformSettings);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.registrationMode).toBe('invite');
  });

  it('stores accounts with lowercased, unique emails', async () => {
    const [created] = await db.insert(accounts).values({ email: 'ana@example.com' }).returning();
    expect(created?.status).toBe('active');
    await expect(db.insert(accounts).values({ email: 'ana@example.com' })).rejects.toThrow();
    await expect(db.insert(accounts).values({ email: 'Ana@Example.com' })).rejects.toThrow();
  });

  it('allows a claimable bot account without email, but not an active one', async () => {
    await db.insert(accounts).values({ legacyUsername: 'pepe', status: 'claimable' });
    await expect(db.insert(accounts).values({ legacyUsername: 'luis' })).rejects.toThrow();
  });

  it('allows a single root account', async () => {
    await db.insert(accounts).values({ email: 'root@example.com', isRoot: true, isSuperadmin: true });
    await expect(
      db.insert(accounts).values({ email: 'root2@example.com', isRoot: true, isSuperadmin: true }),
    ).rejects.toThrow();
    const roots = await db.select().from(accounts).where(eq(accounts.isRoot, true));
    expect(roots).toHaveLength(1);
  });
});
