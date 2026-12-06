import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDb, createPool } from './client';

export const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url));

/** Applies the pending migrations and makes sure the settings row exists. */
export async function runMigrations(connectionString: string): Promise<void> {
  const pool = createPool(connectionString, 1);
  try {
    const db = createDb(pool);
    await migrate(db, { migrationsFolder });
    await pool.query('insert into platform_settings (id) values (1) on conflict (id) do nothing');
  } finally {
    await pool.end();
  }
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const url = process.env.DATABASE_URL ?? 'postgres://veweb:veweb@localhost:5432/veweb';
  runMigrations(url)
    .then(() => console.info('Migrations applied.'))
    .catch((error: unknown) => {
      console.error(error);
      process.exit(1);
    });
}
