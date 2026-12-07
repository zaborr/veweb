import { orderItems, orders, priceTiers, products, productVariants } from '@veweb/db';
import { localized, msg, orderTotals, takesOrders, type Lang } from '@veweb/domain';
import { and, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { Account, Deps } from '../context';
import { ApiError } from '../lib/errors';
import { audit } from './audit';
import type { Gb } from './gbs';
import { gbManagers, notify } from './notify';
import { settleStatus } from './payments';

type OrderRow = typeof orders.$inferSelect;
export type ChangeItems = { variantId: string; quantity: number }[];

const OPEN = ['awaiting_payment', 'payment_review', 'paid'] as const;

/** The versions asked for, priced as they are today (also inside a transaction). */
async function price(db: Pick<Deps['db'], 'select'>, gbId: string, items: ChangeItems) {
  const ids = items.map((i) => i.variantId);
  if (new Set(ids).size !== ids.length) {
    throw ApiError.badRequest('duplicate_variant', 'Cada versión solo puede ir una vez; suma las unidades.');
  }
  const rows =
    ids.length === 0
      ? []
      : await db
          .select({ variant: productVariants, product: products })
          .from(productVariants)
          .innerJoin(products, eq(products.id, productVariants.productId))
          .where(
            and(
              inArray(productVariants.id, ids),
              eq(products.gbId, gbId),
              eq(products.visible, true),
              eq(productVariants.active, true),
            ),
          );
  if (rows.length !== ids.length) throw ApiError.badRequest('bad_variant', 'Algún producto ya no está.');
  const tiers =
    ids.length === 0 ? [] : await db.select().from(priceTiers).where(inArray(priceTiers.variantId, ids));
  const lines = items.map((item) => ({
    ...rows.find((r) => r.variant.id === item.variantId)!,
    quantity: item.quantity,
  }));
  const totals = orderTotals(
    lines.map((l) => ({
      quantity: l.quantity,
      basePrice: l.variant.priceCents,
      tiers: tiers
        .filter((t) => t.variantId === l.variant.id)
        .map((t) => ({ minQuantity: t.minQuantity, unitPrice: t.unitPriceCents })),
    })),
    null,
  );
  return lines.map((l, i) => ({
    variantId: l.variant.id,
    productName: l.product.name,
    productNameEn: l.product.nameEn,
    variantName: l.variant.name,
    quantity: l.quantity,
    unitPriceCents: totals.lines[i]?.unitPrice ?? l.variant.priceCents,
    lineCents: totals.lines[i]?.total ?? 0,
  }));
}

/** The change as people read it: each line and the new total. */
export async function changeView(deps: Deps, order: OrderRow, lang: Lang) {
  if (!order.changeRequest) return null;
  try {
    const lines = await price(deps.db, order.gbId, order.changeRequest.items);
    const fees = await deps.db
      .select({ cents: sql<number>`coalesce(sum(${orderItems.lineCents}), 0)::int` })
      .from(orderItems)
      .where(and(eq(orderItems.orderId, order.id), isNull(orderItems.variantId)));
    const items = lines.reduce((sum, l) => sum + l.lineCents, 0) + (fees[0]?.cents ?? 0);
    return {
      requestedAt: order.changeRequest.requestedAt,
      items: lines.map((l) => ({
        variantId: l.variantId,
        productName: localized(lang, l.productName, l.productNameEn),
        variantName: l.variantName,
        quantity: l.quantity,
        lineCents: l.lineCents,
      })),
      totalCents: items + order.shippingCents,
    };
  } catch {
    // A product went away since: the change can only be rejected.
    return { requestedAt: order.changeRequest.requestedAt, items: [], totalCents: null };
  }
}

/** The customer asks to change the products of an order that is not shipped yet, while the GB takes orders. */
export async function requestChange(deps: Deps, gb: Gb, order: OrderRow, items: ChangeItems) {
  if (
    !(OPEN as readonly string[]).includes(order.status) ||
    !takesOrders(gb.status, gb.closesAt, deps.now())
  ) {
    throw ApiError.conflict('not_changeable', 'Este pedido ya no se puede cambiar. Escribe al organizador.');
  }
  if (items.length === 0) {
    throw ApiError.badRequest(
      'empty_order',
      'Añade al menos un producto. Para quitarlo todo, cancela el pedido.',
    );
  }
  await price(deps.db, gb.id, items);
  await deps.db
    .update(orders)
    .set({ changeRequest: { items, requestedAt: deps.now().toISOString() } })
    .where(eq(orders.id, order.id));
  await notify(deps, await gbManagers(deps, gb.id), {
    title: msg('{gb}: piden cambiar el pedido #{number}', { gb: gb.name, number: order.number }),
    link: `/staff/gb/${gb.id}/pedido/${order.id}`,
  });
}

export async function withdrawChange(deps: Deps, order: OrderRow) {
  await deps.db.update(orders).set({ changeRequest: null }).where(eq(orders.id, order.id));
}

/**
 * An admin applies the change: the old products go back to stock, the new
 * ones are taken, the total is worked out again, and the order waits for the
 * difference (or owes it back) as its payments say.
 */
export async function approveChange(deps: Deps, actor: Account, gb: Gb, orderId: string) {
  const order = await deps.db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.gbId, gb.id)))
      .for('update');
    if (!current?.changeRequest || !(OPEN as readonly string[]).includes(current.status)) {
      throw ApiError.conflict('no_change', 'Este pedido no tiene ningún cambio pendiente.');
    }
    const lines = await price(tx, gb.id, current.changeRequest.items);
    const old = await tx
      .select()
      .from(orderItems)
      .where(and(eq(orderItems.orderId, current.id), isNotNull(orderItems.variantId)));
    for (const item of old) {
      await tx
        .update(productVariants)
        .set({ stock: sql`${productVariants.stock} + ${item.quantity}` })
        .where(and(eq(productVariants.id, item.variantId!), isNotNull(productVariants.stock)));
    }
    for (const line of lines) {
      const taken = await tx
        .update(productVariants)
        .set({ stock: sql`${productVariants.stock} - ${line.quantity}` })
        .where(
          and(
            eq(productVariants.id, line.variantId),
            or(isNull(productVariants.stock), sql`${productVariants.stock} >= ${line.quantity}`),
          ),
        )
        .returning({ id: productVariants.id });
      if (taken.length === 0) {
        throw ApiError.conflict(
          'out_of_stock',
          'No quedan suficientes unidades de {product} ({variant}). Cambia la cantidad en tu carrito.',
          { product: line.productName, variant: line.variantName },
        );
      }
    }
    await tx
      .delete(orderItems)
      .where(and(eq(orderItems.orderId, current.id), isNotNull(orderItems.variantId)));
    await tx.insert(orderItems).values(lines.map((l) => ({ ...l, orderId: current.id })));
    const [fees] = await tx
      .select({ cents: sql<number>`coalesce(sum(${orderItems.lineCents}), 0)::int` })
      .from(orderItems)
      .where(and(eq(orderItems.orderId, current.id), isNull(orderItems.variantId)));
    const itemsCents = lines.reduce((sum, l) => sum + l.lineCents, 0) + (fees?.cents ?? 0);
    const [updated] = await tx
      .update(orders)
      .set({ changeRequest: null, itemsCents, totalCents: itemsCents + current.shippingCents })
      .where(eq(orders.id, current.id))
      .returning();
    return settleStatus(tx, updated!, deps.now());
  });
  await audit(deps, actor, 'order.change.approve', { gbId: gb.id, type: 'order', id: order.id });
  await notify(deps, [order.accountId], {
    title: msg('Hemos cambiado tu pedido #{number}', { number: order.number }),
    body: msg(
      order.status === 'awaiting_payment'
        ? 'Paga la diferencia para que cuente.'
        : order.paidCents > order.totalCents
          ? 'Te devolveremos lo que pagaste de más.'
          : 'No tienes que hacer nada más.',
    ),
    link: `/pedidos/${order.id}`,
  });
  return order;
}

export async function rejectChange(deps: Deps, actor: Account, gb: Gb, orderId: string, note: string) {
  const [order] = await deps.db
    .update(orders)
    .set({ changeRequest: null })
    .where(and(eq(orders.id, orderId), eq(orders.gbId, gb.id), isNotNull(orders.changeRequest)))
    .returning();
  if (!order) throw ApiError.conflict('no_change', 'Este pedido no tiene ningún cambio pendiente.');
  await audit(deps, actor, 'order.change.reject', {
    gbId: gb.id,
    type: 'order',
    id: order.id,
    details: { note },
  });
  await notify(deps, [order.accountId], {
    title: msg('No hemos podido cambiar tu pedido #{number}', { number: order.number }),
    body: note,
    link: `/pedidos/${order.id}`,
  });
}
