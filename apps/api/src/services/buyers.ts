import {
  accounts,
  cartItems,
  orderItems,
  orders,
  products,
  productVariants,
  testingEntries,
  testings,
} from '@veweb/db';
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Deps } from '../context';
import { ApiError } from '../lib/errors';
import type { Gb } from './gbs';

const UNPAID = ['awaiting_payment', 'payment_review'] as const;

/**
 * The people of a GB, one row each: what they have across their orders
 * (cancelled ones left out) and their cart.
 */
export async function buyersOf(deps: Deps, gb: Gb) {
  const units = deps.db
    .select({ orderId: orderItems.orderId, units: sql<number>`sum(${orderItems.quantity})`.as('units') })
    .from(orderItems)
    .groupBy(orderItems.orderId)
    .as('units');
  const byOrder = await deps.db
    .select({
      accountId: orders.accountId,
      orders: sql<number>`count(*)::int`,
      units: sql<number>`coalesce(sum(${units.units}), 0)::int`,
      totalCents: sql<number>`sum(${orders.totalCents})::int`,
      paidCents: sql<number>`sum(${orders.paidCents})::int`,
      dueCents: sql<number>`sum(case when ${orders.status} in ('awaiting_payment', 'payment_review') then greatest(${orders.totalCents} - ${orders.paidCents}, 0) else 0 end)::int`,
      lastOrderAt: sql<Date>`max(${orders.createdAt})`,
    })
    .from(orders)
    .leftJoin(units, eq(units.orderId, orders.id))
    .where(and(eq(orders.gbId, gb.id), ne(orders.status, 'cancelled')))
    .groupBy(orders.accountId);
  const inCart = await deps.db
    .select({ accountId: cartItems.accountId, units: sql<number>`sum(${cartItems.quantity})::int` })
    .from(cartItems)
    .where(eq(cartItems.gbId, gb.id))
    .groupBy(cartItems.accountId);

  const ids = [...new Set([...byOrder.map((r) => r.accountId), ...inCart.map((r) => r.accountId)])].filter(
    (id): id is string => Boolean(id),
  );
  if (ids.length === 0) return [];
  const people = await deps.db
    .select({ id: accounts.id, email: accounts.email, username: accounts.legacyUsername })
    .from(accounts)
    .where(inArray(accounts.id, ids));
  return people
    .map((p) => {
      const o = byOrder.find((r) => r.accountId === p.id);
      return {
        accountId: p.id,
        email: p.email,
        username: p.username,
        orders: o?.orders ?? 0,
        units: o?.units ?? 0,
        totalCents: o?.totalCents ?? 0,
        paidCents: o?.paidCents ?? 0,
        dueCents: o?.dueCents ?? 0,
        cartUnits: inCart.find((r) => r.accountId === p.id)?.units ?? 0,
        lastOrderAt: o?.lastOrderAt ?? null,
      };
    })
    .sort((a, b) => (a.email ?? a.username ?? '').localeCompare(b.email ?? b.username ?? ''));
}

/** One person in a GB: their orders, their cart and their testings. */
export async function buyerOf(deps: Deps, gb: Gb, accountId: string) {
  const [person] = await deps.db
    .select({ id: accounts.id, email: accounts.email, username: accounts.legacyUsername })
    .from(accounts)
    .where(eq(accounts.id, accountId));
  if (!person) throw ApiError.notFound('Este usuario no existe.');
  const [theirOrders, cart, entries] = await Promise.all([
    deps.db
      .select({
        id: orders.id,
        number: orders.number,
        status: orders.status,
        totalCents: orders.totalCents,
        paidCents: orders.paidCents,
        createdAt: orders.createdAt,
      })
      .from(orders)
      .where(and(eq(orders.gbId, gb.id), eq(orders.accountId, accountId)))
      .orderBy(desc(orders.createdAt)),
    deps.db
      .select({ product: products.name, variant: productVariants.name, quantity: cartItems.quantity })
      .from(cartItems)
      .innerJoin(productVariants, eq(productVariants.id, cartItems.variantId))
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(and(eq(cartItems.gbId, gb.id), eq(cartItems.accountId, accountId)))
      .orderBy(asc(products.name)),
    deps.db
      .select({
        testingId: testings.id,
        title: testings.title,
        amountCents: testingEntries.amountCents,
        volunteer: testingEntries.volunteer,
        orderStatus: orders.status,
      })
      .from(testingEntries)
      .innerJoin(testings, eq(testings.id, testingEntries.testingId))
      .innerJoin(orders, eq(orders.id, testingEntries.orderId))
      .where(and(eq(testings.gbId, gb.id), eq(testingEntries.accountId, accountId))),
  ]);
  if (theirOrders.length === 0 && cart.length === 0) throw ApiError.notFound('Este usuario no existe.');
  return {
    buyer: person,
    orders: theirOrders,
    cart,
    testings: entries.filter((e) => e.orderStatus !== 'cancelled'),
    dueCents: theirOrders
      .filter((o) => (UNPAID as readonly string[]).includes(o.status))
      .reduce((sum, o) => sum + Math.max(o.totalCents - o.paidCents, 0), 0),
  };
}
