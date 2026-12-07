import { accounts, orders } from '@veweb/db';
import { formatCents, msg } from '@veweb/domain';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { Account, Deps } from '../context';
import { ApiError } from '../lib/errors';
import { audit } from './audit';
import type { Gb } from './gbs';
import { notify } from './notify';

type OrderRow = typeof orders.$inferSelect;

/**
 * What is owed back on an order: all that was paid if it was cancelled,
 * otherwise what was paid beyond its total; less what was already returned.
 */
export function owedBack(
  order: Pick<OrderRow, 'status' | 'paidCents' | 'totalCents' | 'refundedCents'>,
): number {
  const extra =
    order.status === 'cancelled' ? order.paidCents : Math.max(order.paidCents - order.totalCents, 0);
  return Math.max(extra - order.refundedCents, 0);
}

/** Every order of the GB with money to give back, oldest first. */
export async function refundsOf(deps: Deps, gb: Gb) {
  const rows = await deps.db
    .select({ order: orders, email: accounts.email, username: accounts.legacyUsername })
    .from(orders)
    .leftJoin(accounts, eq(accounts.id, orders.accountId))
    .where(
      and(
        eq(orders.gbId, gb.id),
        sql`(case when ${orders.status} = 'cancelled' then ${orders.paidCents}
                  else greatest(${orders.paidCents} - ${orders.totalCents}, 0) end) > ${orders.refundedCents}`,
      ),
    )
    .orderBy(asc(orders.number));
  return rows.map(({ order, email, username }) => ({
    orderId: order.id,
    number: order.number,
    email: email ?? username,
    status: order.status,
    reason: order.status === 'cancelled' ? ('cancelled' as const) : ('overpaid' as const),
    owedCents: owedBack(order),
    refundedCents: order.refundedCents,
    currency: order.currency,
  }));
}

/** The admin sent money back: it is noted on the order and the customer is told. */
export async function markRefunded(
  deps: Deps,
  actor: Account,
  gb: Gb,
  orderId: string,
  amountCents?: number,
) {
  const [order] = await deps.db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.gbId, gb.id)));
  if (!order) throw ApiError.notFound('Este pedido no existe.');
  const owed = owedBack(order);
  if (owed === 0) throw ApiError.conflict('nothing_owed', 'Este pedido no tiene nada que devolver.');
  const amount = Math.min(amountCents ?? owed, owed);
  const [updated] = await deps.db
    .update(orders)
    .set({ refundedCents: sql`${orders.refundedCents} + ${amount}`, refundedAt: deps.now() })
    .where(and(eq(orders.id, order.id), eq(orders.refundedCents, order.refundedCents)))
    .returning();
  if (!updated) throw ApiError.conflict('changed', 'El pedido acaba de cambiar. Vuelve a intentarlo.');
  await audit(deps, actor, 'order.refund', { gbId: gb.id, type: 'order', id: order.id, details: { amount } });
  await notify(deps, [order.accountId], {
    title: msg('Te hemos devuelto {amount} {currency} del pedido #{number}', {
      amount: formatCents(amount),
      currency: order.currency,
      number: order.number,
    }),
    link: `/pedidos/${order.id}`,
  });
  return updated;
}
