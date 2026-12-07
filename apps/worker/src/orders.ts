import { isLang, msg, render, type Msg } from '@veweb/domain';
import {
  accounts,
  emailOutbox,
  gbAdmins,
  gbs,
  notifications,
  orderItems,
  orders,
  payments,
  productVariants,
  type Database,
} from '@veweb/db';
import { and, eq, inArray, isNotNull, isNull, lt, lte, or, sql } from 'drizzle-orm';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** An inbox message with the details for one account, in its language. */
async function inbox(db: Database, accountId: string | null, title: Msg, link: string) {
  if (!accountId) return;
  const [account] = await db
    .select({ language: accounts.language })
    .from(accounts)
    .where(eq(accounts.id, accountId));
  const language = account?.language;
  const lang = isLang(language) ? language : 'es';
  await db.insert(notifications).values({ accountId, title: render(lang, title), link });
}

async function newsTo(db: Database, accountIds: (string | null)[], template: 'news' | 'admin_tasks') {
  const ids = accountIds.filter((id): id is string => id !== null);
  if (ids.length === 0) return;
  const rows = await db.select().from(accounts).where(inArray(accounts.id, ids));
  const to = rows.filter((a) => a.email && (template === 'admin_tasks' || a.emailNotifications));
  if (to.length === 0) return;
  await db
    .insert(emailOutbox)
    .values(to.map((a) => ({ toEmail: a.email ?? '', template, priority: template === 'news' ? 1 : 2 })));
}

/**
 * Cancels orders left unpaid past their GB's limit (with no payment waiting
 * for review) and puts their units back in stock. The limit counts from the
 * last thing that happened: the order, or a payment sent or rejected (someone
 * whose payment was rejected gets the whole time again). Orders copied from
 * the bot count from the copy.
 */
export async function cancelUnpaidOrders(db: Database, now: Date): Promise<number> {
  const stale = await db
    .select({ id: orders.id, accountId: orders.accountId, number: orders.number })
    .from(orders)
    .innerJoin(gbs, eq(gbs.id, orders.gbId))
    .where(
      and(
        eq(orders.status, 'awaiting_payment'),
        eq(orders.paidCents, 0),
        lt(
          sql`greatest(
            ${orders.createdAt},
            case when ${orders.legacy} then ${orders.reminderSentAt} end,
            (select max(coalesce(${payments.decidedAt}, ${payments.createdAt})) from ${payments} where ${payments.orderId} = ${orders.id})
          )`,
          sql`${now}::timestamptz - make_interval(hours => ${gbs.autoCancelHours})`,
        ),
      ),
    );
  let cancelled = 0;
  for (const order of stale) {
    const done = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(orders)
        .set({ status: 'cancelled', cancelledAt: now, cancelReason: 'Cancelado por falta de pago' })
        .where(and(eq(orders.id, order.id), eq(orders.status, 'awaiting_payment')))
        .returning({ id: orders.id });
      if (!row) return false;
      const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, order.id));
      for (const item of items) {
        if (!item.variantId) continue;
        await tx
          .update(productVariants)
          .set({ stock: sql`${productVariants.stock} + ${item.quantity}` })
          .where(and(eq(productVariants.id, item.variantId), sql`${productVariants.stock} is not null`));
      }
      return true;
    });
    if (done) {
      cancelled += 1;
      await inbox(
        db,
        order.accountId,
        msg('El pedido #{number} se ha cancelado por falta de pago', { number: order.number }),
        `/pedidos/${order.id}`,
      );
      await newsTo(db, [order.accountId], 'news');
    }
  }
  return cancelled;
}

/**
 * GBs whose closing date has come stop taking orders; their admins get a
 * notice. Payments and shipping go on.
 */
export async function closeDueGbs(db: Database, now: Date): Promise<number> {
  const closed = await db
    .update(gbs)
    .set({ status: 'closed', updatedAt: now })
    .where(and(eq(gbs.status, 'open'), isNotNull(gbs.closesAt), lte(gbs.closesAt, now)))
    .returning({ id: gbs.id, name: gbs.name });
  for (const gb of closed) {
    const admins = await db.select({ id: gbAdmins.accountId }).from(gbAdmins).where(eq(gbAdmins.gbId, gb.id));
    for (const admin of admins) {
      await inbox(
        db,
        admin.id,
        msg('{name} se ha cerrado: ha llegado su fecha de cierre.', { name: gb.name }),
        `/staff/gb/${gb.id}`,
      );
    }
  }
  return closed.length;
}

/** One reminder per order, 24 hours after it was placed, if still unpaid. */
export async function remindUnpaidOrders(db: Database, now: Date): Promise<number> {
  const due = await db
    .update(orders)
    .set({ reminderSentAt: now })
    .where(
      and(
        eq(orders.status, 'awaiting_payment'),
        isNull(orders.reminderSentAt),
        lt(orders.createdAt, new Date(now.getTime() - DAY)),
      ),
    )
    .returning({ id: orders.id, accountId: orders.accountId, number: orders.number });
  for (const o of due)
    await inbox(
      db,
      o.accountId,
      msg('Recuerda pagar el pedido #{number}', { number: o.number }),
      `/pedidos/${o.id}`,
    );
  await newsTo(db, [...new Set(due.map((o) => o.accountId))], 'news');
  return due.length;
}

/**
 * Tells each GB admin, at most once a day, that there are payments to review
 * or orders to ship. The email says nothing more.
 */
export async function remindAdmins(db: Database, now: Date): Promise<number> {
  const busy = await db
    .selectDistinct({ gbId: orders.gbId })
    .from(orders)
    .leftJoin(payments, and(eq(payments.orderId, orders.id), isNull(payments.decision)))
    .where(
      or(
        eq(orders.status, 'paid'),
        and(eq(orders.status, 'payment_review'), sql`${payments.id} is not null`),
      ),
    );
  if (busy.length === 0) return 0;
  const admins = await db
    .selectDistinct({ id: accounts.id })
    .from(gbAdmins)
    .innerJoin(accounts, eq(accounts.id, gbAdmins.accountId))
    .where(
      and(
        inArray(
          gbAdmins.gbId,
          busy.map((b) => b.gbId),
        ),
        eq(accounts.status, 'active'),
        or(isNull(accounts.lastAdminDigestAt), lt(accounts.lastAdminDigestAt, new Date(now.getTime() - DAY))),
      ),
    );
  if (admins.length === 0) return 0;
  const ids = admins.map((a) => a.id);
  await db.update(accounts).set({ lastAdminDigestAt: now }).where(inArray(accounts.id, ids));
  await newsTo(db, ids, 'admin_tasks');
  return ids.length;
}
