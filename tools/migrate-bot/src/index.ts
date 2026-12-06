import { createDb, createPool } from '@veweb/db';
import { readBot } from './source';
import { planMigration } from './transform';
import { applyPlan, assertEmpty } from './write';

/**
 * Copies the bot's data into an empty veweb, once.
 *
 *   BOT_DATABASE_URL=… DATABASE_URL=… UPLOADS_DIR=… npm run migrate-bot            (only shows what it would copy)
 *   BOT_DATABASE_URL=… DATABASE_URL=… UPLOADS_DIR=… npm run migrate-bot -- --write  (copies)
 *
 * The bot's database is only read, in one snapshot.
 */
const write = process.argv.includes('--write');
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
  await assertEmpty(db);
  const plan = planMigration(bot, new Date());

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
