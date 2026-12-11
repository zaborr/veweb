import { createDb, createPool } from '@veweb/db';
import { readBot } from './source';
import { planMigration } from './transform';
import { applyGb, onlyGb } from './single';
import { applyPlan, assertEmpty } from './write';

/**
 * Copies the bot's data into an empty veweb, once; or one GB into a veweb in use.
 *
 *   BOT_DATABASE_URL=… DATABASE_URL=… UPLOADS_DIR=… npm run migrate-bot            (only shows what it would copy)
 *   BOT_DATABASE_URL=… DATABASE_URL=… UPLOADS_DIR=… npm run migrate-bot -- --write  (copies)
 *   … npm run migrate-bot -- --gb <address> [--replace] [--write]                  (only that GB)
 *
 * The bot's database is only read, in one snapshot.
 */
const write = process.argv.includes('--write');
const gbIndex = process.argv.indexOf('--gb');
const onlySlug = gbIndex >= 0 ? process.argv[gbIndex + 1] : undefined;
const replace = process.argv.includes('--replace');
const botUrl = process.env.BOT_DATABASE_URL;
const targetUrl = process.env.DATABASE_URL;
const uploadsDir = process.env.UPLOADS_DIR ?? './uploads';
if (!botUrl || !targetUrl) {
  console.error('BOT_DATABASE_URL and DATABASE_URL are required.');
  process.exit(1);
}

const botPool = createPool(botUrl, 1);
const targetPool = createPool(targetUrl, 2);
try {
  const bot = await readBot(botPool);
  const db = createDb(targetPool);
  if (!onlySlug) await assertEmpty(db);
  const full = planMigration(bot, new Date());
  const plan = onlySlug ? onlyGb(full, onlySlug) : full;

  const counts: Record<string, number> = {
    accounts: plan.accounts.length,
    'superadmins (to claim)': plan.accounts.filter((a) => a.isSuperadmin).length,
    GBs: plan.gbs.length,
    'GB team members': plan.gbAdmins.length,
    'list entries (VIP, members, blocked)': plan.accessEntries.length,
    products: plan.products.length,
    versions: plan.variants.length,
    'quantity discounts': plan.priceTiers.length,
    'shipping zones': plan.shippingZones.length,
    'payment methods': plan.paymentMethods.length,
    orders: plan.orders.length,
    'order lines': plan.orderItems.length,
    payments: plan.payments.length,
    'transaction ids blocked': plan.usedTxHashes.length,
    testings: plan.testings.length,
    'testing entries': plan.testingEntries.length,
    'lab reports': plan.testingReports.length,
    files: plan.files.length,
    'accepted terms': plan.termsAcceptances.length,
  };
  for (const [what, n] of Object.entries(counts)) console.info(`${String(n).padStart(7)}  ${what}`);
  console.info('Notes:');
  for (const line of plan.notes) console.info(`  - ${line}`);

  if (!write) {
    console.info('\nNothing written. Run again with --write to copy.');
  } else if (onlySlug) {
    const done = await applyGb(db, plan, uploadsDir, replace);
    console.info(
      `\nCopied «${onlySlug}»${done.replaced ? ' (replacing the old copy)' : ''}: ` +
        `${done.reused} accounts already in veweb, ${done.created} new ones waiting to be claimed.`,
    );
  } else {
    await applyPlan(db, plan, uploadsDir);
    console.info('\nCopied. Accounts are waiting to be claimed: with the bot web username and password,');
    console.info('or with a personal invitation from /admin.');
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await Promise.all([botPool.end(), targetPool.end()]);
}
