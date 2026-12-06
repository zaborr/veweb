import { createDb, createPool, gbs, orders } from '@veweb/db';
import { asc } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { eraseOldAddresses } from './retention';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('retention', () => {
  const pool = createPool(url ?? '', 2);
  const db = createDb(pool);
  const now = new Date('2026-12-10T10:00:00Z');

  beforeEach(async () => {
    await pool.query('truncate gbs restart identity cascade');
    await pool.query('insert into platform_settings (id) values (1) on conflict do nothing');
    await pool.query('update platform_settings set retention_days = 90');
  });

  afterAll(async () => {
    await pool.end();
  });

  it('erases addresses of shipped orders of GBs closed long ago, nothing else', async () => {
    const [old] = await db
      .insert(gbs)
      .values({ slug: 'viejo', name: 'Viejo', status: 'finished', updatedAt: new Date('2026-08-01') })
      .returning();
    const [recent] = await db
      .insert(gbs)
      .values({ slug: 'reciente', name: 'Reciente', status: 'closed', updatedAt: new Date('2026-12-01') })
      .returning();
    const base = { currency: 'USD', itemsCents: 1, totalCents: 1, addressData: 'v1:x' };
    await db.insert(orders).values([
      { ...base, gbId: old!.id, status: 'shipped' },
      { ...base, gbId: old!.id, status: 'paid' },
      { ...base, gbId: recent!.id, status: 'shipped' },
    ]);
    expect(await eraseOldAddresses(db, now)).toBe(1);
    const rows = await db.select().from(orders).orderBy(asc(orders.number));
    expect(rows.map((r) => r.addressData)).toEqual([null, 'v1:x', 'v1:x']);
    expect(rows[0]?.anonymizedAt).toEqual(now);
  });
});
