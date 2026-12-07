import {
  accounts,
  createDb,
  createPool,
  emailOutbox,
  gbAdmins,
  gbs,
  orderItems,
  orders,
  payments,
  productVariants,
  products,
} from '@veweb/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { cancelUnpaidOrders, closeDueGbs, remindAdmins, remindUnpaidOrders } from './orders';
import { notifications } from '@veweb/db';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('order jobs', () => {
  const pool = createPool(url ?? '', 2);
  const db = createDb(pool);
  const now = new Date('2026-12-10T10:00:00Z');
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000);

  beforeEach(async () => {
    await pool.query('truncate email_outbox, accounts, gbs restart identity cascade');
  });

  afterAll(async () => {
    await pool.end();
  });

  it('closes GBs whose closing date has come and tells their admins', async () => {
    const [admin] = await db
      .insert(accounts)
      .values({ email: 'org@example.com', language: 'en' })
      .returning();
    const [due] = await db
      .insert(gbs)
      .values({ slug: 'due', name: 'Due', status: 'open', closesAt: hoursAgo(1) })
      .returning();
    await db
      .insert(gbs)
      .values({ slug: 'later', name: 'Later', status: 'open', closesAt: new Date(now.getTime() + 3600_000) });
    await db.insert(gbs).values({ slug: 'none', name: 'None', status: 'open' });
    await db.insert(gbAdmins).values({ gbId: due!.id, accountId: admin!.id });

    expect(await closeDueGbs(db, now)).toBe(1);
    const all = await db.select({ slug: gbs.slug, status: gbs.status }).from(gbs);
    expect(Object.fromEntries(all.map((g) => [g.slug, g.status]))).toEqual({
      due: 'closed',
      later: 'open',
      none: 'open',
    });
    const [note] = await db.select().from(notifications).where(eq(notifications.accountId, admin!.id));
    expect(note?.title).toBe('Due has closed: its closing date has come.');
    expect(await closeDueGbs(db, now)).toBe(0);
  });

  async function setup() {
    const [ana] = await db.insert(accounts).values({ email: 'ana@example.com' }).returning();
    const [gb] = await db
      .insert(gbs)
      .values({ slug: 'gb', name: 'GB', status: 'open', autoCancelHours: 72 })
      .returning();
    const [product] = await db.insert(products).values({ gbId: gb!.id, name: 'P' }).returning();
    const [variant] = await db
      .insert(productVariants)
      .values({ productId: product!.id, name: 'V', priceCents: 1000, stock: 5 })
      .returning();
    const order = async (
      createdAt: Date,
      status: 'awaiting_payment' | 'paid' | 'payment_review' = 'awaiting_payment',
    ) => {
      const [row] = await db
        .insert(orders)
        .values({
          gbId: gb!.id,
          accountId: ana!.id,
          currency: 'USD',
          itemsCents: 2000,
          totalCents: 2000,
          createdAt,
          status,
        })
        .returning();
      await db.insert(orderItems).values({
        orderId: row!.id,
        variantId: variant!.id,
        productName: 'P',
        variantName: 'V',
        quantity: 2,
        unitPriceCents: 1000,
        lineCents: 2000,
      });
      return row!;
    };
    return { ana: ana!, gb: gb!, variant: variant!, order };
  }

  it('cancels orders unpaid past the GB limit and gives the stock back', async () => {
    const { order, variant } = await setup();
    const old = await order(hoursAgo(73));
    const recent = await order(hoursAgo(10));
    expect(await cancelUnpaidOrders(db, now)).toBe(1);
    const [cancelled] = await db.select().from(orders).where(eq(orders.id, old.id));
    expect(cancelled).toMatchObject({ status: 'cancelled', cancelReason: 'Cancelado por falta de pago' });
    expect((await db.select().from(orders).where(eq(orders.id, recent.id)))[0]?.status).toBe(
      'awaiting_payment',
    );
    expect(
      (await db.select().from(productVariants).where(eq(productVariants.id, variant.id)))[0]?.stock,
    ).toBe(7);
    expect((await db.select().from(emailOutbox)).map((e) => e.template)).toEqual(['news']);
  });

  it('counts the limit from a rejected payment, and from the copy for bot orders', async () => {
    const { order } = await setup();
    const rejected = await order(hoursAgo(100));
    await db.insert(payments).values({
      orderId: rejected.id,
      kind: 'manual',
      expectedCents: 2000,
      check: 'manual',
      decision: 'rejected',
      createdAt: hoursAgo(90),
      decidedAt: hoursAgo(5),
    });
    const legacy = await order(hoursAgo(500));
    await db
      .update(orders)
      .set({ legacy: true, reminderSentAt: hoursAgo(1) })
      .where(eq(orders.id, legacy.id));
    expect(await cancelUnpaidOrders(db, now)).toBe(0);
  });

  it('reminds once, after a day', async () => {
    const { order } = await setup();
    await order(hoursAgo(25));
    await order(hoursAgo(5));
    expect(await remindUnpaidOrders(db, now)).toBe(1);
    expect(await remindUnpaidOrders(db, now)).toBe(0);
  });

  it('tells GB admins about pending work at most once a day', async () => {
    const { gb, order } = await setup();
    const [admin] = await db.insert(accounts).values({ email: 'gestor@example.com' }).returning();
    await db.insert(gbAdmins).values({ gbId: gb.id, accountId: admin!.id });
    expect(await remindAdmins(db, now)).toBe(0);
    const review = await order(hoursAgo(1), 'payment_review');
    await db
      .insert(payments)
      .values({ orderId: review.id, kind: 'manual', expectedCents: 2000, check: 'manual' });
    expect(await remindAdmins(db, now)).toBe(1);
    expect(await remindAdmins(db, new Date(now.getTime() + 3600_000))).toBe(0);
    const emails = await db.select().from(emailOutbox);
    expect(emails.map((e) => [e.toEmail, e.template])).toEqual([['gestor@example.com', 'admin_tasks']]);
  });
});
