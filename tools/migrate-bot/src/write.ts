import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import {
  accessEntries,
  accounts,
  categories,
  files,
  gbAdmins,
  gbs,
  orderItems,
  orders,
  paymentMethods,
  payments,
  platformSettings,
  priceTiers,
  productVariants,
  products,
  shippingZones,
  termsAcceptances,
  testingEntries,
  testingReports,
  testings,
  usedTxHashes,
  type Database,
} from '@veweb/db';
import { count, eq } from 'drizzle-orm';
import type { Plan } from './transform';

/** Rows per insert: well under Postgres' limit of 65 535 parameters. */
const CHUNK = 500;

async function insertAll<T>(rows: T[], insert: (chunk: T[]) => Promise<unknown>): Promise<void> {
  for (let i = 0; i < rows.length; i += CHUNK) await insert(rows.slice(i, i + CHUNK));
}

/** veweb must be fresh: the copy is made once, before anyone uses the site. */
export async function assertEmpty(db: Database): Promise<void> {
  const [gb] = await db.select({ n: count() }).from(gbs);
  const [order] = await db.select({ n: count() }).from(orders);
  if ((gb?.n ?? 0) > 0 || (order?.n ?? 0) > 0) {
    throw new Error('veweb already has GBs or orders: the bot can only be copied into an empty site.');
  }
}

/**
 * Writes the files, then every row in one transaction. If the transaction
 * fails, the files written are removed again, so a failed run leaves nothing.
 */
export async function applyPlan(db: Database, plan: Plan, uploadsDir: string): Promise<void> {
  const root = resolve(uploadsDir);
  const written: string[] = [];
  try {
    for (const file of plan.files) {
      const path = join(root, file.row.storageKey);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, file.bytes, { flag: 'wx' });
      written.push(path);
    }
    await db.transaction(async (tx) => {
      await assertEmpty(tx as unknown as Database);
      await insertAll(plan.accounts, (c) => tx.insert(accounts).values(c));
      await insertAll(plan.gbs, (c) => tx.insert(gbs).values(c));
      await insertAll(plan.gbAdmins, (c) => tx.insert(gbAdmins).values(c).onConflictDoNothing());
      await insertAll(plan.accessEntries, (c) => tx.insert(accessEntries).values(c));
      await insertAll(
        plan.files.map((f) => f.row),
        (c) => tx.insert(files).values(c),
      );
      await insertAll(plan.categories, (c) => tx.insert(categories).values(c));
      await insertAll(plan.products, (c) => tx.insert(products).values(c));
      await insertAll(plan.variants, (c) => tx.insert(productVariants).values(c));
      await insertAll(plan.priceTiers, (c) => tx.insert(priceTiers).values(c));
      await insertAll(plan.shippingZones, (c) => tx.insert(shippingZones).values(c));
      await insertAll(plan.paymentMethods, (c) => tx.insert(paymentMethods).values(c));
      // Oldest first: order numbers follow the bot's order.
      await insertAll(plan.orders, (c) => tx.insert(orders).values(c));
      await insertAll(plan.orderItems, (c) => tx.insert(orderItems).values(c));
      await insertAll(plan.payments, (c) => tx.insert(payments).values(c));
      await insertAll(plan.usedTxHashes, (c) => tx.insert(usedTxHashes).values(c));
      await insertAll(plan.testings, (c) => tx.insert(testings).values(c));
      await insertAll(plan.testingEntries, (c) => tx.insert(testingEntries).values(c));
      await insertAll(plan.testingReports, (c) => tx.insert(testingReports).values(c));
      await insertAll(plan.termsAcceptances, (c) => tx.insert(termsAcceptances).values(c));
      if (plan.settings) {
        await tx
          .update(platformSettings)
          .set({ banner: plan.settings.banner, retentionDays: plan.settings.retentionDays })
          .where(eq(platformSettings.id, 1));
      }
    });
  } catch (error) {
    await Promise.all(written.map((path) => rm(path, { force: true })));
    throw error;
  }
}
