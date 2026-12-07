import { loadConfig } from '@veweb/config';
import { createDb, createPool } from '@veweb/db';
import { brevoTransport, smtpTransport } from '@veweb/mail';
import { botHashChecker } from './botHashes';
import { cleanUp } from './cleanup';
import { cancelUnpaidOrders, closeDueGbs, remindAdmins, remindUnpaidOrders } from './orders';
import { sendDueEmails } from './outbox';
import { eraseOldAddresses } from './retention';
import { checkDuePayments } from './payments';

const config = loadConfig();
const pool = createPool(config.DATABASE_URL, 4);
const db = createDb(pool);
const transport =
  config.MAIL_PROVIDER === 'brevo' && config.BREVO_API_KEY
    ? brevoTransport(config.BREVO_API_KEY, config.MAIL_FROM)
    : smtpTransport(config.SMTP_URL, config.MAIL_FROM);

let stopping = false;
const timers: NodeJS.Timeout[] = [];

/** Runs a job every `ms`, never two of the same at once, logging failures. */
function every(name: string, ms: number, job: () => Promise<unknown>) {
  let running = false;
  const tick = async () => {
    if (running || stopping) return;
    running = true;
    try {
      await job();
    } catch (error) {
      console.error(`Job ${name} failed:`, error);
    } finally {
      running = false;
    }
  };
  void tick();
  timers.push(setInterval(() => void tick(), ms));
}

every('email', 15_000, () =>
  sendDueEmails({
    db,
    transport,
    site: { name: config.SITE_NAME, url: config.PUBLIC_URL },
    dailyLimit: config.MAIL_DAILY_LIMIT,
    now: () => new Date(),
  }),
);
every('cleanup', 60 * 60 * 1000, async () => {
  await cleanUp(db, new Date());
  await eraseOldAddresses(db, new Date());
});

every('orders', 5 * 60_000, async () => {
  const now = new Date();
  await closeDueGbs(db, now);
  await cancelUnpaidOrders(db, now);
  await remindUnpaidOrders(db, now);
  await remindAdmins(db, now);
});

const bot = config.BOT_DATABASE_URL ? botHashChecker(config.BOT_DATABASE_URL) : null;
every('payments', 60_000, () =>
  checkDuePayments({
    db,
    rpc: { base: config.RPC_BASE_URL, ethereum: config.RPC_ETHEREUM_URL, solana: config.RPC_SOLANA_URL },
    now: () => new Date(),
    ...(bot ? { usedByBot: bot.usedByBot } : {}),
  }),
);

console.info('veweb worker started');

const stop = () => {
  stopping = true;
  for (const timer of timers) clearInterval(timer);
  void Promise.all([pool.end(), bot?.end()]).then(() => process.exit(0));
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
