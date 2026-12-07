import { orders, payments, usedTxHashes } from '@veweb/db';
import { msg, normalizeTxHash } from '@veweb/domain';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Account, Deps } from '../context';
import { ApiError } from '../lib/errors';
import { audit } from './audit';
import { managedGb } from './gbs';
import { notify } from './notify';
import { EXPLORER_TX, methodOfGb } from './setup';

type Order = typeof orders.$inferSelect;
type Payment = typeof payments.$inferSelect;

const PAYABLE: Order['status'][] = ['awaiting_payment', 'payment_review'];

/**
 * A customer says they paid. Crypto: the hash is stored in its canonical
 * spelling and reserved at once, so the same transaction cannot pay two
 * orders even before it is checked. Without a hash, an admin looks for it.
 */
export async function reportPayment(
  deps: Deps,
  account: Account,
  order: Order,
  input: { methodId: string; txHash?: string | undefined; reference?: string | undefined },
): Promise<Payment> {
  if (!PAYABLE.includes(order.status)) {
    throw ApiError.conflict('not_payable', 'Este pedido ya no está pendiente de pago.');
  }
  const method = await methodOfGb(deps, order.gbId, input.methodId);
  if (!method.active) throw ApiError.badRequest('method_off', 'Esta forma de pago ya no se usa. Elige otra.');
  const expectedCents = order.totalCents - order.paidCents;

  let hash: string | null = null;
  if (method.kind === 'crypto' && input.txHash?.trim()) {
    const family = method.chain === 'solana' ? 'solana' : 'evm';
    const result = normalizeTxHash(family, input.txHash);
    if (!result.ok) {
      const message =
        family === 'evm'
          ? 'Ese código no parece un hash: empieza por 0x y tiene 64 letras y números después.'
          : 'Ese código no parece una firma de Solana. Cópiala otra vez desde la wallet.';
      throw ApiError.badRequest('bad_hash', message, { txHash: message });
    }
    hash = result.hash;
  }

  return deps.db.transaction(async (tx) => {
    const [payment] = await tx
      .insert(payments)
      .values({
        orderId: order.id,
        methodId: method.id,
        kind: method.kind,
        chain: method.chain,
        txHash: hash,
        reference: input.reference?.trim() || null,
        expectedCents,
        check: method.kind === 'crypto' && hash ? 'pending' : 'manual',
        createdAt: deps.now(),
        nextCheckAt: deps.now(),
      })
      .returning();
    if (!payment) throw new Error('Payment not stored');
    if (hash && method.chain) {
      const reserved = await tx
        .insert(usedTxHashes)
        .values({ chain: method.chain, hash, paymentId: payment.id })
        .onConflictDoNothing()
        .returning({ hash: usedTxHashes.hash });
      if (reserved.length === 0) {
        throw ApiError.conflict(
          'tx_used',
          'Ese pago ya se usó para otro pedido. Si crees que es un error, escribe al organizador.',
        );
      }
    }
    await tx
      .update(orders)
      .set({ status: 'payment_review' })
      .where(and(eq(orders.id, order.id), eq(orders.status, 'awaiting_payment')));
    return payment;
  });
}

/** The payment and its order, when the account administers the order's GB. */
async function managedPayment(deps: Deps, actor: Account, paymentId: string) {
  const [row] = await deps.db
    .select({ payment: payments, order: orders })
    .from(payments)
    .innerJoin(orders, eq(orders.id, payments.orderId))
    .where(eq(payments.id, paymentId));
  if (!row) throw ApiError.notFound('Este pago no existe.');
  await managedGb(deps, actor, row.order.gbId);
  return row;
}

/**
 * An admin accepts a payment, counting `acceptedCents` (by default what was
 * expected). The order is paid once the payments cover its total.
 */
/**
 * Checks a crypto payment on the blockchain again (the worker does it within
 * a minute), for one that came out wrong or was left for a person: a
 * transfer that was still on its way, or a node that answered badly.
 */
export async function recheckPayment(deps: Deps, actor: Account, paymentId: string) {
  const { payment } = await managedPayment(deps, actor, paymentId);
  if (payment.decision) throw ApiError.conflict('decided', 'Este pago ya está revisado.');
  if (payment.kind !== 'crypto' || !payment.txHash) {
    throw ApiError.conflict('not_crypto', 'Solo se comprueban de nuevo los pagos en cripto.');
  }
  if (!['failed', 'short', 'over', 'manual'].includes(payment.check)) {
    throw ApiError.conflict('not_rechecked', 'Este pago no hace falta comprobarlo de nuevo.');
  }
  await deps.db
    .update(payments)
    .set({ check: 'pending', checkAttempts: 0, nextCheckAt: deps.now() })
    .where(and(eq(payments.id, payment.id), isNull(payments.decision)));
}

export async function acceptPayment(deps: Deps, actor: Account, paymentId: string, acceptedCents?: number) {
  const { payment, order } = await managedPayment(deps, actor, paymentId);
  if (payment.decision) throw ApiError.conflict('decided', 'Este pago ya está revisado.');
  if (!PAYABLE.includes(order.status)) {
    throw ApiError.conflict('not_payable', 'Este pedido ya no está pendiente de pago.');
  }
  const amount = acceptedCents ?? payment.expectedCents;
  const now = deps.now();
  // All in one transaction, with the decision taken only once and the paid
  // amount added in the database: two clicks or two admins never count it twice.
  const updated = await deps.db.transaction(async (tx) => {
    const decided = await tx
      .update(payments)
      .set({
        decision: 'accepted',
        acceptedCents: amount,
        decidedBy: actor.isRoot ? null : actor.id,
        decidedAt: now,
      })
      .where(and(eq(payments.id, payment.id), isNull(payments.decision)))
      .returning({ id: payments.id });
    if (decided.length === 0) throw ApiError.conflict('decided', 'Este pago ya está revisado.');
    const [row] = await tx
      .update(orders)
      .set({ paidCents: sql`${orders.paidCents} + ${amount}` })
      .where(and(eq(orders.id, order.id), inArray(orders.status, PAYABLE)))
      .returning();
    if (!row) throw ApiError.conflict('not_payable', 'Este pedido ya no está pendiente de pago.');
    return settleStatus(tx, row, now);
  });
  await audit(deps, actor, 'payment.accept', {
    gbId: order.gbId,
    type: 'payment',
    id: payment.id,
    details: { orderNumber: order.number, amountCents: amount },
  });
  const covered = updated.status === 'paid';
  await notify(deps, [order.accountId], {
    title: covered
      ? msg('Pago confirmado del pedido #{number}', { number: order.number })
      : msg('Hemos recibido parte del pago del pedido #{number}', { number: order.number }),
    body: msg(
      covered ? 'Lo enviaremos cuando llegue el material.' : 'Entra en el pedido para ver lo que falta.',
    ),
    link: `/pedidos/${order.id}`,
  });
}

type Tx = Parameters<Parameters<Deps['db']['transaction']>[0]>[0];

/**
 * Where an order stands after a payment decision: paid once covered; under
 * review while some payment still waits for a decision; otherwise waiting for
 * the rest.
 */
/** Status from what is paid: paid, payment being checked, or awaiting payment. */
export async function settleStatus(tx: Tx, order: Order, now: Date): Promise<Order> {
  let status: Order['status'];
  if (order.paidCents >= order.totalCents) status = 'paid';
  else {
    const [waiting] = await tx
      .select({ id: payments.id })
      .from(payments)
      .where(and(eq(payments.orderId, order.id), isNull(payments.decision)))
      .limit(1);
    status = waiting ? 'payment_review' : 'awaiting_payment';
  }
  const [row] = await tx
    .update(orders)
    .set({ status, paidAt: status === 'paid' ? (order.paidAt ?? now) : null })
    .where(eq(orders.id, order.id))
    .returning();
  return row ?? order;
}

/** An admin rejects a payment; its hash is freed so a corrected one can be sent. */
export async function rejectPayment(deps: Deps, actor: Account, paymentId: string, note: string) {
  const { payment, order } = await managedPayment(deps, actor, paymentId);
  if (payment.decision) throw ApiError.conflict('decided', 'Este pago ya está revisado.');
  await deps.db.transaction(async (tx) => {
    const decided = await tx
      .update(payments)
      .set({ decision: 'rejected', note, decidedBy: actor.isRoot ? null : actor.id, decidedAt: deps.now() })
      .where(and(eq(payments.id, payment.id), isNull(payments.decision)))
      .returning({ id: payments.id });
    if (decided.length === 0) throw ApiError.conflict('decided', 'Este pago ya está revisado.');
    // A hash that really paid something else, or that is older than the
    // order, stays reserved.
    if (payment.txHash && payment.chain && payment.check !== 'used' && payment.check !== 'old') {
      await tx
        .delete(usedTxHashes)
        .where(and(eq(usedTxHashes.chain, payment.chain), eq(usedTxHashes.paymentId, payment.id)));
    }
    const [current] = await tx.select().from(orders).where(eq(orders.id, order.id));
    if (current && current.status === 'payment_review') await settleStatus(tx, current, deps.now());
  });
  await audit(deps, actor, 'payment.reject', {
    gbId: order.gbId,
    type: 'payment',
    id: payment.id,
    details: { note },
  });
  await notify(deps, [order.accountId], {
    title: msg('Hay un problema con el pago del pedido #{number}', { number: order.number }),
    body: note,
    link: `/pedidos/${order.id}`,
  });
}

/** Payments of some orders, newest first, as admins see them. */
export async function paymentsOf(deps: Deps, orderIds: string[]) {
  if (orderIds.length === 0) return [];
  const rows = await deps.db
    .select()
    .from(payments)
    .where(inArray(payments.orderId, orderIds))
    .orderBy(desc(payments.createdAt));
  return rows.map((p) => ({
    id: p.id,
    orderId: p.orderId,
    kind: p.kind,
    chain: p.chain,
    txHash: p.txHash,
    explorerUrl: p.txHash && p.chain ? `${EXPLORER_TX[p.chain]}${p.txHash}` : null,
    reference: p.reference,
    expectedCents: p.expectedCents,
    check: p.check,
    receivedUnits: p.receivedUnits,
    decision: p.decision,
    acceptedCents: p.acceptedCents,
    note: p.note,
    createdAt: p.createdAt,
  }));
}

/** Payments waiting for a decision in a GB, oldest first. */
export async function paymentsToReview(deps: Deps, gbId: string) {
  const rows = await deps.db
    .select({ id: payments.id, orderId: payments.orderId })
    .from(payments)
    .innerJoin(orders, eq(orders.id, payments.orderId))
    .where(and(eq(orders.gbId, gbId), eq(orders.status, 'payment_review')))
    .orderBy(asc(payments.createdAt));
  const all = await paymentsOf(deps, [...new Set(rows.map((r) => r.orderId))]);
  return all.filter((p) => p.decision === null);
}
