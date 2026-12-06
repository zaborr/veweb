import { gbs, orders, platformSettings, type Database } from '@veweb/db';
import { and, eq, inArray, isNotNull, lt, sql } from 'drizzle-orm';

/**
 * Erases the address and phone of orders of GBs closed for longer than the
 * retention set by superadmins. Amounts and products stay.
 */
export async function eraseOldAddresses(db: Database, now: Date): Promise<number> {
  const [settings] = await db.select().from(platformSettings).where(eq(platformSettings.id, 1));
  const days = settings?.retentionDays ?? 90;
  const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const done = await db
    .update(orders)
    .set({ addressData: null, anonymizedAt: now })
    .where(
      and(
        isNotNull(orders.addressData),
        inArray(
          orders.gbId,
          db
            .select({ id: gbs.id })
            .from(gbs)
            .where(and(inArray(gbs.status, ['closed', 'finished']), lt(gbs.updatedAt, cutoff))),
        ),
        // Orders still on their way keep the address.
        sql`${orders.status} in ('shipped', 'cancelled')`,
      ),
    )
    .returning({ id: orders.id });
  return done.length;
}
