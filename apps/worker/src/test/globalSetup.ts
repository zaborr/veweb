import { createPool, runMigrations } from '@veweb/db';

/** Starts every run from an empty test database with the current migrations. */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) return;
  const pool = createPool(url, 1);
  await pool.query(
    'drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public',
  );
  await pool.end();
  await runMigrations(url);
}
