import { centsToUnits, checkTransfer, type Chain, type Fetch, type RpcUrls, type Token } from '@veweb/chain';
import { orders, paymentMethods, payments, type Database } from '@veweb/db';
import { and, asc, eq, lte } from 'drizzle-orm';

export interface PaymentCheckDeps {
  db: Database;
  rpc: RpcUrls;
  now: () => Date;
  /** Whether the bot (while both run) already used this hash. */
  usedByBot?: (chain: Chain, hash: string) => Promise<boolean>;
  fetchImpl?: Fetch;
}

const BATCH = 20;
/** Unconfirmed transactions are looked at again for a day, then left to an admin. */
const GIVE_UP_MS = 24 * 60 * 60 * 1000;
/**
 * A transfer made before the order existed cannot be its payment: someone may
 * be passing off an old transaction to the same wallet. An hour of margin for
 * clocks and for people who pay while ordering.
 */
const BEFORE_ORDER_MARGIN_MS = 60 * 60 * 1000;

/** The stablecoin that matches a GB's currency. */
const tokenFor = (currency: string): Token | null =>
  currency === 'USD' ? 'USDC' : currency === 'EUR' ? 'EURC' : null;

/**
 * Checks the reported crypto payments that are due: did the right token reach
 * the GB's wallet, for how much? The result helps the admin decide; it never
 * marks an order paid on its own.
 */
export async function checkDuePayments(deps: PaymentCheckDeps): Promise<number> {
  const now = deps.now();
  const due = await deps.db
    .select({ payment: payments, method: paymentMethods, order: orders })
    .from(payments)
    .innerJoin(orders, eq(orders.id, payments.orderId))
    .innerJoin(paymentMethods, eq(paymentMethods.id, payments.methodId))
    .where(and(eq(payments.check, 'pending'), eq(payments.kind, 'crypto'), lte(payments.nextCheckAt, now)))
    .orderBy(asc(payments.nextCheckAt))
    .limit(BATCH);

  for (const { payment, method, order } of due) {
    const set = (values: Partial<typeof payments.$inferInsert>) =>
      deps.db.update(payments).set(values).where(eq(payments.id, payment.id));
    const chain = method.chain;
    const token = method.token;
    if (!payment.txHash || !chain || !token || !method.address || tokenFor(order.currency) !== token) {
      await set({ check: 'manual' });
      continue;
    }
    if (deps.usedByBot && (await deps.usedByBot(chain, payment.txHash))) {
      await set({ check: 'used' });
      continue;
    }
    try {
      const result = await checkTransfer(
        deps.rpc,
        chain,
        token,
        payment.txHash,
        method.address,
        deps.fetchImpl,
      );
      if (result.state === 'pending') {
        const tooOld = now.getTime() - payment.createdAt.getTime() > GIVE_UP_MS;
        await set(
          tooOld
            ? { check: 'failed', checkAttempts: payment.checkAttempts + 1 }
            : {
                checkAttempts: payment.checkAttempts + 1,
                nextCheckAt: new Date(now.getTime() + Math.min(15, payment.checkAttempts + 1) * 60_000),
              },
        );
        continue;
      }
      if (result.state === 'failed') {
        await set({ check: 'failed', checkAttempts: payment.checkAttempts + 1 });
        continue;
      }
      if (result.timestamp * 1000 < order.createdAt.getTime() - BEFORE_ORDER_MARGIN_MS) {
        await set({
          check: 'old',
          receivedUnits: result.amount.toString(),
          checkAttempts: payment.checkAttempts + 1,
        });
        continue;
      }
      const expected = centsToUnits(payment.expectedCents);
      const check =
        result.amount === 0n
          ? 'failed'
          : result.amount < expected
            ? 'short'
            : result.amount > expected
              ? 'over'
              : 'ok';
      await set({ check, receivedUnits: result.amount.toString(), checkAttempts: payment.checkAttempts + 1 });
    } catch (error) {
      // The node did not answer: try again in a few minutes.
      console.warn(`Payment ${payment.id}: ${error instanceof Error ? error.message : String(error)}`);
      await set({
        checkAttempts: payment.checkAttempts + 1,
        nextCheckAt: new Date(now.getTime() + 5 * 60_000),
      });
    }
  }
  return due.length;
}
