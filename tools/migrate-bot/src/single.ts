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
import { eq, inArray } from 'drizzle-orm';
import type { Plan } from './transform';

/**
 * One GB of the plan, with only what belongs to it: its catalogue, orders,
 * payments, testings and lists, and the accounts that appear in them.
 */
export function onlyGb(plan: Plan, slug: string): Plan {
  const gb = plan.gbs.find((g) => g.slug === slug);
  if (!gb) {
    throw new Error(`The bot has no GB «${slug}». Its GBs: ${plan.gbs.map((g) => g.slug).join(', ')}`);
  }
  const gbId = gb.id!;
  const productIds = new Set(plan.products.filter((p) => p.gbId === gbId).map((p) => p.id!));
  const variantIds = new Set(plan.variants.filter((v) => productIds.has(v.productId)).map((v) => v.id!));
  const orderIds = new Set(plan.orders.filter((o) => o.gbId === gbId).map((o) => o.id!));
  const paymentIds = new Set(plan.payments.filter((p) => orderIds.has(p.orderId)).map((p) => p.id!));
  const testingIds = new Set(plan.testings.filter((t) => t.gbId === gbId).map((t) => t.id!));
  const reports = plan.testingReports.filter((r) => testingIds.has(r.testingId));
  const products_ = plan.products.filter((p) => productIds.has(p.id!));
  const fileIds = new Set([
    ...products_.map((p) => p.imageFileId).filter(Boolean),
    ...reports.map((r) => r.fileId),
  ]);

  const part: Plan = {
    accounts: [],
    gbs: [gb],
    gbAdmins: plan.gbAdmins.filter((a) => a.gbId === gbId),
    accessEntries: plan.accessEntries.filter((e) => e.gbId === gbId),
    files: plan.files.filter((f) => fileIds.has(f.row.id)),
    categories: plan.categories.filter((c) => c.gbId === gbId),
    products: products_,
    variants: plan.variants.filter((v) => variantIds.has(v.id!)),
    priceTiers: plan.priceTiers.filter((t) => variantIds.has(t.variantId)),
    shippingZones: plan.shippingZones.filter((z) => z.gbId === gbId),
    paymentMethods: plan.paymentMethods.filter((m) => m.gbId === gbId),
    orders: plan.orders.filter((o) => orderIds.has(o.id!)),
    orderItems: plan.orderItems.filter((i) => orderIds.has(i.orderId)),
    payments: plan.payments.filter((p) => paymentIds.has(p.id!)),
    usedTxHashes: plan.usedTxHashes.filter((h) => h.paymentId && paymentIds.has(h.paymentId)),
    testings: plan.testings.filter((t) => testingIds.has(t.id!)),
    testingEntries: plan.testingEntries.filter((e) => testingIds.has(e.testingId)),
    testingReports: reports,
    termsAcceptances: plan.termsAcceptances.filter((t) => t.gbId === gbId),
    settings: null,
    notes: plan.notes,
  };
  // The accounts any of those rows points to.
  const used = new Set<string>();
  const accountIds = new Set(plan.accounts.map((a) => a.id!));
  for (const rows of rowLists(part)) {
    for (const row of rows) {
      for (const value of Object.values(row as Record<string, unknown>)) {
        if (typeof value === 'string' && accountIds.has(value)) used.add(value);
      }
    }
  }
  part.accounts = plan.accounts.filter((a) => used.has(a.id!));
  return part;
}

function rowLists(plan: Plan): object[][] {
  return [
    plan.gbs,
    plan.gbAdmins,
    plan.accessEntries,
    plan.files.map((f) => f.row),
    plan.categories,
    plan.products,
    plan.variants,
    plan.priceTiers,
    plan.shippingZones,
    plan.paymentMethods,
    plan.orders,
    plan.orderItems,
    plan.payments,
    plan.usedTxHashes,
    plan.testings,
    plan.testingEntries,
    plan.testingReports,
    plan.termsAcceptances,
  ];
}

/**
 * Accounts already in veweb (from the first copy, claimed or not) are the
 * same people: rows point to them instead of new copies. Matched by the
 * bot username, then by email.
 */
async function reuseAccounts(db: Database, part: Plan): Promise<number> {
  const names = part.accounts.map((a) => a.legacyUsername).filter((n): n is string => Boolean(n));
  const emails = part.accounts.map((a) => a.email).filter((e): e is string => Boolean(e));
  const existing = [
    ...(names.length
      ? await db.select().from(accounts).where(inArray(accounts.legacyUsername, names))
      : []),
    ...(emails.length ? await db.select().from(accounts).where(inArray(accounts.email, emails)) : []),
  ];
  const swap = new Map<string, string>();
  for (const a of part.accounts) {
    const same =
      existing.find((e) => a.legacyUsername && e.legacyUsername === a.legacyUsername) ??
      existing.find((e) => a.email && e.email === a.email);
    if (same) swap.set(a.id!, same.id);
  }
  part.accounts = part.accounts.filter((a) => !swap.has(a.id!));
  for (const rows of rowLists(part)) {
    for (const row of rows as Record<string, unknown>[]) {
      for (const [key, value] of Object.entries(row)) {
        if (typeof value === 'string' && swap.has(value)) row[key] = swap.get(value);
      }
    }
  }
  return swap.size;
}

/**
 * Copies one GB into a veweb in use. A GB with the same address that is
 * already there (from the first copy) is only replaced when asked, and
 * only if nobody ordered in it on the web.
 */
export async function applyGb(
  db: Database,
  part: Plan,
  uploadsDir: string,
  replace: boolean,
): Promise<{ reused: number; created: number; replaced: boolean }> {
  const gb = part.gbs[0]!;
  const [already] = await db.select().from(gbs).where(eq(gbs.slug, gb.slug));
  if (already && !replace) {
    throw new Error(
      `veweb already has a GB at «${gb.slug}». Run with --replace to put the bot's in its place.`,
    );
  }
  if (already) {
    const theirs = await db
      .select({ legacy: orders.legacy })
      .from(orders)
      .where(eq(orders.gbId, already.id));
    if (theirs.some((o) => !o.legacy)) {
      throw new Error(`«${gb.slug}» has orders made on the web: it is not replaced.`);
    }
  }
  const reused = await reuseAccounts(db, part);
  const root = resolve(uploadsDir);
  const written: string[] = [];
  try {
    for (const file of part.files) {
      const path = join(root, file.row.storageKey);
      await mkdir(dirname(path), { recursive: true });
      try {
        await writeFile(path, file.bytes, { flag: 'wx' });
        written.push(path);
      } catch (error) {
        // The same photo from the first copy: keep it.
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
    }
    await db.transaction(async (tx) => {
      if (already) {
        await tx.delete(testings).where(eq(testings.gbId, already.id));
        await tx.delete(orders).where(eq(orders.gbId, already.id));
        await tx.delete(gbs).where(eq(gbs.id, already.id));
      }
      if (part.accounts.length) await tx.insert(accounts).values(part.accounts);
      await tx.insert(gbs).values(part.gbs);
      if (part.gbAdmins.length) await tx.insert(gbAdmins).values(part.gbAdmins).onConflictDoNothing();
      if (part.accessEntries.length) await tx.insert(accessEntries).values(part.accessEntries).onConflictDoNothing();
      if (part.files.length) {
        await tx
          .insert(files)
          .values(part.files.map((f) => f.row))
          .onConflictDoNothing();
      }
      if (part.categories.length) await tx.insert(categories).values(part.categories);
      if (part.products.length) await tx.insert(products).values(part.products);
      if (part.variants.length) await tx.insert(productVariants).values(part.variants);
      if (part.priceTiers.length) await tx.insert(priceTiers).values(part.priceTiers);
      if (part.shippingZones.length) await tx.insert(shippingZones).values(part.shippingZones);
      if (part.paymentMethods.length) await tx.insert(paymentMethods).values(part.paymentMethods);
      if (part.orders.length) await tx.insert(orders).values(part.orders);
      if (part.orderItems.length) await tx.insert(orderItems).values(part.orderItems);
      if (part.payments.length) await tx.insert(payments).values(part.payments);
      // A hash already blocked (by the first copy) stays blocked.
      if (part.usedTxHashes.length) await tx.insert(usedTxHashes).values(part.usedTxHashes).onConflictDoNothing();
      if (part.testings.length) await tx.insert(testings).values(part.testings);
      if (part.testingEntries.length) await tx.insert(testingEntries).values(part.testingEntries);
      if (part.testingReports.length) await tx.insert(testingReports).values(part.testingReports);
      if (part.termsAcceptances.length) {
        await tx.insert(termsAcceptances).values(part.termsAcceptances).onConflictDoNothing();
      }
    });
  } catch (error) {
    await Promise.all(written.map((path) => rm(path, { force: true })));
    throw error;
  }
  return { reused, created: part.accounts.length, replaced: Boolean(already) };
}
