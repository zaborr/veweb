import {
  accounts,
  gbs,
  orderItems,
  orders,
  productVariants,
  testingEntries,
  testingReports,
  testings,
} from '@veweb/db';
import {
  msg,
  coveredTiers,
  drawWinner,
  formatCents,
  localized,
  missingForNextTier,
  BLOCK_HASH,
  type Lang,
} from '@veweb/domain';
import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Account, Deps } from '../context';
import { ApiError } from '../lib/errors';
import type { Gb } from './gbs';
import { notify } from './notify';
import { creditOrder } from './orders';

type Testing = typeof testings.$inferSelect;
const PAID = ['paid', 'shipped'] as const;

const cents = z.number().int().min(0).max(100_000_000);

export const testingBody = z.object({
  title: z.string().trim().min(3, 'Escribe un título, como «Testing de Producto A».').max(120),
  labName: z.string().trim().min(2, 'Escribe el laboratorio.').max(80),
  description: z.string().trim().max(3000).default(''),
  titleEn: z
    .string()
    .trim()
    .max(120)
    .nullish()
    .transform((v) => (v === undefined ? undefined : v || null)),
  descriptionEn: z
    .string()
    .trim()
    .max(3000)
    .nullish()
    .transform((v) => (v === undefined ? undefined : v || null)),
  productId: z.uuid().nullable().default(null),
  feeCents: cents,
  feeMode: z.enum(['mandatory', 'optional']).default('optional'),
  tiers: z
    .array(
      z.object({
        name: z.string().trim().min(1, 'Escribe el nombre del análisis.').max(80),
        costCents: cents.positive(),
      }),
    )
    .min(1, 'Añade al menos un análisis con su precio.')
    .max(20),
});

/** The money in the pot: what paid orders bring to the testing. */
export async function potOf(deps: Deps, testingIds: string[]): Promise<Map<string, number>> {
  const pot = new Map<string, number>();
  if (testingIds.length === 0) return pot;
  const rows = await deps.db
    .select({ testingId: testingEntries.testingId, total: sql<string>`sum(${testingEntries.amountCents})` })
    .from(testingEntries)
    .innerJoin(orders, eq(orders.id, testingEntries.orderId))
    .where(and(inArray(testingEntries.testingId, testingIds), inArray(orders.status, [...PAID])))
    .groupBy(testingEntries.testingId);
  for (const r of rows) pot.set(r.testingId, Number(r.total));
  return pot;
}

/** A testing as customers see it: progress, their part, reports they can open. */
export async function testingsForCustomer(deps: Deps, account: Account, gb: Gb, lang: Lang = 'es') {
  const list = await deps.db
    .select()
    .from(testings)
    .where(eq(testings.gbId, gb.id))
    .orderBy(desc(testings.createdAt));
  const ids = list.map((t) => t.id);
  const [pot, mine, reports] = await Promise.all([
    potOf(deps, ids),
    ids.length === 0
      ? []
      : deps.db
          .select({ entry: testingEntries, orderStatus: orders.status })
          .from(testingEntries)
          .innerJoin(orders, eq(orders.id, testingEntries.orderId))
          .where(and(inArray(testingEntries.testingId, ids), eq(testingEntries.accountId, account.id))),
    ids.length === 0
      ? []
      : deps.db
          .select()
          .from(testingReports)
          .where(inArray(testingReports.testingId, ids))
          .orderBy(desc(testingReports.createdAt)),
  ]);
  return list.map((t) => {
    const p = pot.get(t.id) ?? 0;
    const entry = mine.find((m) => m.entry.testingId === t.id && m.entry.kind === 'join');
    const topUpCents = mine
      .filter(
        (m) =>
          m.entry.testingId === t.id &&
          m.entry.kind === 'topup' &&
          (PAID as readonly string[]).includes(m.orderStatus),
      )
      .reduce((sum, m) => sum + m.entry.amountCents, 0);
    const paid = entry ? (PAID as readonly string[]).includes(entry.orderStatus) : false;
    return {
      id: t.id,
      title: localized(lang, t.title, t.titleEn),
      labName: t.labName,
      productId: t.productId,
      description: localized(lang, t.description, t.descriptionEn),
      feeCents: t.feeCents,
      feeMode: t.feeMode,
      status: t.status,
      tiers: t.tiers,
      potCents: p,
      covered: coveredTiers(p, t.tiers),
      missingCents: missingForNextTier(p, t.tiers),
      mine: entry
        ? {
            orderId: entry.entry.orderId,
            paid,
            volunteer: entry.entry.volunteer,
            drawn: t.draw?.winner === entry.entry.id,
            topUpCents,
          }
        : null,
      draw: t.draw ? { blockHash: t.draw.blockHash, candidates: t.draw.candidates.length } : null,
      // Reports only for those who took part and paid.
      reports: paid
        ? reports
            .filter((r) => r.testingId === t.id)
            .map((r) => ({ id: r.id, fileId: r.fileId, createdAt: r.createdAt }))
        : [],
    };
  });
}

/**
 * Joins a testing: an order of only the fee plus what the person adds, paid
 * like any other order.
 */
export async function joinTesting(
  deps: Deps,
  account: Account,
  gb: Gb,
  testingId: string,
  input: { extraCents: number; volunteer: boolean },
) {
  if (!account.emailVerifiedAt) {
    throw ApiError.forbidden(
      'verify_email',
      'Confirma tu correo antes de apuntarte. Mira el enlace que te enviamos.',
    );
  }
  const [testing] = await deps.db
    .select()
    .from(testings)
    .where(and(eq(testings.id, testingId), eq(testings.gbId, gb.id)));
  if (!testing) throw ApiError.notFound('Este testing no existe.');
  if (testing.status !== 'open')
    throw ApiError.conflict('testing_closed', 'Este testing ya no admite participantes.');
  const amount = testing.feeCents + input.extraCents;
  if (amount <= 0) throw ApiError.badRequest('amount', 'Indica cuánto quieres aportar.');

  return deps.db.transaction(async (tx) => {
    await releaseCancelledEntry(tx, testing.id, account.id);
    const [order] = await tx
      .insert(orders)
      .values({
        gbId: gb.id,
        accountId: account.id,
        currency: gb.currency,
        itemsCents: amount,
        totalCents: amount,
        createdAt: deps.now(),
      })
      .returning();
    if (!order) throw new Error('Order not created');
    await tx.insert(orderItems).values({
      orderId: order.id,
      productName: 'Testing de laboratorio',
      productNameEn: 'Lab testing',
      variantName: testing.title,
      quantity: 1,
      unitPriceCents: amount,
      lineCents: amount,
    });
    const inserted = await tx
      .insert(testingEntries)
      .values({
        testingId: testing.id,
        accountId: account.id,
        orderId: order.id,
        amountCents: amount,
        extraCents: input.extraCents,
        volunteer: input.volunteer,
      })
      .onConflictDoNothing()
      .returning({ id: testingEntries.id });
    if (inserted.length === 0) throw ApiError.conflict('already_in', 'Ya estás apuntado a este testing.');
    return order;
  });
}

type Tx = Parameters<Parameters<Deps['db']['transaction']>[0]>[0];

/**
 * An entry whose order was cancelled no longer counts: it is removed so the
 * person can join again (and pays the fee again).
 */
export async function releaseCancelledEntry(tx: Tx, testingId: string, accountId: string) {
  await tx
    .delete(testingEntries)
    .where(
      and(
        eq(testingEntries.testingId, testingId),
        eq(testingEntries.accountId, accountId),
        inArray(
          testingEntries.orderId,
          tx.select({ id: orders.id }).from(orders).where(eq(orders.status, 'cancelled')),
        ),
      ),
    );
}

/**
 * Mandatory testings of the products in a cart that the account is not in
 * yet: their fee goes into the order being placed.
 */
export async function mandatoryTestingsFor(deps: Deps, account: Account, gbId: string, productIds: string[]) {
  if (productIds.length === 0) return [];
  const list = await deps.db
    .select()
    .from(testings)
    .where(
      and(
        eq(testings.gbId, gbId),
        eq(testings.status, 'open'),
        eq(testings.feeMode, 'mandatory'),
        inArray(testings.productId, productIds),
      ),
    );
  if (list.length === 0) return [];
  // Entries of cancelled orders do not count: the fee is due again.
  const mine = await deps.db
    .select({ testingId: testingEntries.testingId })
    .from(testingEntries)
    .innerJoin(orders, eq(orders.id, testingEntries.orderId))
    .where(
      and(
        inArray(
          testingEntries.testingId,
          list.map((t) => t.id),
        ),
        eq(testingEntries.accountId, account.id),
        ne(orders.status, 'cancelled'),
      ),
    );
  return list.filter((t) => !mine.some((m) => m.testingId === t.id));
}

/** Everything about a testing for its GB's admins. */
export async function testingForStaff(deps: Deps, testing: Testing) {
  const [pot, entries, reports] = await Promise.all([
    potOf(deps, [testing.id]),
    deps.db
      .select({
        entry: testingEntries,
        email: accounts.email,
        orderStatus: orders.status,
        number: orders.number,
      })
      .from(testingEntries)
      .innerJoin(orders, eq(orders.id, testingEntries.orderId))
      .leftJoin(accounts, eq(accounts.id, testingEntries.accountId))
      .where(eq(testingEntries.testingId, testing.id))
      .orderBy(asc(testingEntries.createdAt)),
    deps.db
      .select()
      .from(testingReports)
      .where(eq(testingReports.testingId, testing.id))
      .orderBy(desc(testingReports.createdAt)),
  ]);
  const p = pot.get(testing.id) ?? 0;
  return {
    ...testing,
    potCents: p,
    covered: coveredTiers(p, testing.tiers),
    missingCents: missingForNextTier(p, testing.tiers),
    entries: entries.map((e) => ({
      id: e.entry.id,
      email: e.email,
      orderNumber: e.number,
      paid: (PAID as readonly string[]).includes(e.orderStatus),
      amountCents: e.entry.amountCents,
      volunteer: e.entry.volunteer,
      winner: testing.draw?.winner === e.entry.id,
      topUp: e.entry.kind === 'topup',
    })),
    reports: reports.map((r) => ({ id: r.id, fileId: r.fileId, note: r.note, createdAt: r.createdAt })),
  };
}

/**
 * Draws the donor among volunteers whose part is paid, in the order they
 * joined, with a Bitcoin block hash chosen after the list is closed.
 */
export async function drawDonor(deps: Deps, testing: Testing, blockHash: string) {
  const hash = blockHash.trim().toLowerCase();
  if (!BLOCK_HASH.test(hash)) {
    throw ApiError.badRequest('bad_block', 'Pega el hash del bloque: 64 letras y números.', {
      blockHash: 'Hash no válido.',
    });
  }
  if (testing.draw) throw ApiError.conflict('drawn', 'Este sorteo ya se hizo.');
  const volunteers = await deps.db
    .select({ id: testingEntries.id })
    .from(testingEntries)
    .innerJoin(orders, eq(orders.id, testingEntries.orderId))
    .where(
      and(
        eq(testingEntries.testingId, testing.id),
        eq(testingEntries.volunteer, true),
        inArray(orders.status, [...PAID]),
      ),
    )
    .orderBy(asc(testingEntries.createdAt), asc(testingEntries.id));
  const candidates = volunteers.map((v) => v.id);
  if (candidates.length === 0)
    throw ApiError.conflict('no_volunteers', 'No hay voluntarios con su parte pagada.');
  const draw = {
    blockHash: hash,
    candidates,
    winner: drawWinner(hash, candidates),
    at: deps.now().toISOString(),
  };
  const saved = await deps.db
    .update(testings)
    .set({ draw })
    .where(and(eq(testings.id, testing.id), isNull(testings.draw)))
    .returning({ id: testings.id });
  if (saved.length === 0) throw ApiError.conflict('drawn', 'Este sorteo ya se hizo.');
  return draw;
}

/** Whether an account may open a report: paid participant of its testing. */
export async function canReadReport(deps: Deps, account: Account, fileId: string): Promise<boolean> {
  const [row] = await deps.db
    .select({ id: testingReports.id })
    .from(testingReports)
    .innerJoin(testingEntries, eq(testingEntries.testingId, testingReports.testingId))
    .innerJoin(orders, eq(orders.id, testingEntries.orderId))
    .where(
      and(
        eq(testingReports.fileId, fileId),
        eq(testingEntries.accountId, account.id),
        inArray(orders.status, [...PAID]),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** Tells paid participants the report is ready (inbox with details, neutral email). */
export async function notifyParticipants(deps: Deps, testingId: string): Promise<void> {
  const rows = await deps.db
    .selectDistinct({ accountId: testingEntries.accountId })
    .from(testingEntries)
    .innerJoin(orders, eq(orders.id, testingEntries.orderId))
    .where(and(eq(testingEntries.testingId, testingId), inArray(orders.status, [...PAID])));
  const [testing] = await deps.db
    .select({ title: testings.title, slug: gbs.slug })
    .from(testings)
    .innerJoin(gbs, eq(gbs.id, testings.gbId))
    .where(eq(testings.id, testingId));
  await notify(
    deps,
    rows.map((r) => r.accountId),
    {
      title: testing
        ? msg('Ya está el informe de «{title}»', { title: testing.title })
        : msg('Ya está el informe de tu testing'),
      link: testing ? `/gb/${testing.slug}/testings` : undefined,
    },
  );
}

/** The person's joining entry (not a top-up) whose order goes ahead. */
async function joinedEntry(deps: Pick<Deps, 'db'>, testingId: string, accountId: string) {
  const [row] = await deps.db
    .select({ entry: testingEntries })
    .from(testingEntries)
    .innerJoin(orders, eq(orders.id, testingEntries.orderId))
    .where(
      and(
        eq(testingEntries.testingId, testingId),
        eq(testingEntries.accountId, accountId),
        eq(testingEntries.kind, 'join'),
        ne(orders.status, 'cancelled'),
      ),
    );
  return row?.entry ?? null;
}

/**
 * A participant adds more to a testing whose pot falls short (an extra
 * round): an order of only that amount, paid like any other.
 */
export async function topUpTesting(
  deps: Deps,
  account: Account,
  gb: Gb,
  testingId: string,
  amountCents: number,
) {
  const [testing] = await deps.db
    .select()
    .from(testings)
    .where(and(eq(testings.id, testingId), eq(testings.gbId, gb.id)));
  if (!testing) throw ApiError.notFound('Este testing no existe.');
  if (testing.status !== 'open' && testing.status !== 'closed') {
    throw ApiError.conflict('testing_closed', 'Este testing ya no admite aportaciones.');
  }
  if (!(await joinedEntry(deps, testing.id, account.id))) {
    throw ApiError.conflict('not_in', 'Primero apúntate al testing.');
  }
  return deps.db.transaction(async (tx) => {
    const [order] = await tx
      .insert(orders)
      .values({
        gbId: gb.id,
        accountId: account.id,
        currency: gb.currency,
        itemsCents: amountCents,
        totalCents: amountCents,
        createdAt: deps.now(),
      })
      .returning();
    if (!order) throw new Error('Order not created');
    await tx.insert(orderItems).values({
      orderId: order.id,
      productName: 'Aportación extra al testing',
      productNameEn: 'Extra contribution to the testing',
      variantName: testing.title,
      quantity: 1,
      unitPriceCents: amountCents,
      lineCents: amountCents,
    });
    await tx.insert(testingEntries).values({
      testingId: testing.id,
      accountId: account.id,
      orderId: order.id,
      amountCents,
      extraCents: amountCents,
      kind: 'topup',
    });
    return order;
  });
}

/** Who a reminder goes to. */
export type ReminderAudience = 'unpaid' | 'participants' | 'buyers';

/**
 * Reminds people about a testing: those whose part is unpaid, every
 * participant (to ask for more when the pot falls short), or those who
 * bought its product and have not joined.
 */
export async function remindAboutTesting(deps: Deps, gb: Gb, testing: Testing, audience: ReminderAudience) {
  const link = `/gb/${gb.slug}/testings`;
  let ids: string[] = [];
  if (audience === 'buyers') {
    if (!testing.productId)
      throw ApiError.conflict('no_product', 'Este testing no va unido a ningún producto.');
    const buyers = await deps.db
      .selectDistinct({ accountId: orders.accountId })
      .from(orderItems)
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .innerJoin(productVariants, eq(productVariants.id, orderItems.variantId))
      .where(
        and(
          eq(orders.gbId, gb.id),
          ne(orders.status, 'cancelled'),
          eq(productVariants.productId, testing.productId),
        ),
      );
    const joined = await deps.db
      .selectDistinct({ accountId: testingEntries.accountId })
      .from(testingEntries)
      .innerJoin(orders, eq(orders.id, testingEntries.orderId))
      .where(and(eq(testingEntries.testingId, testing.id), ne(orders.status, 'cancelled')));
    const inIt = new Set(joined.map((j) => j.accountId));
    ids = buyers.map((b) => b.accountId).filter((id): id is string => Boolean(id) && !inIt.has(id));
    await notify(deps, ids, {
      title: msg('Hay un testing de lo que has comprado: {title}', { title: testing.title }),
      body: msg('Apúntate para que se haga cuanto antes.'),
      link,
    });
    return ids.length;
  }
  const rows = await deps.db
    .select({ accountId: testingEntries.accountId, status: orders.status })
    .from(testingEntries)
    .innerJoin(orders, eq(orders.id, testingEntries.orderId))
    .where(and(eq(testingEntries.testingId, testing.id), ne(orders.status, 'cancelled')));
  if (audience === 'unpaid') {
    ids = [
      ...new Set(
        rows
          .filter((r) => !(PAID as readonly string[]).includes(r.status))
          .map((r) => r.accountId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    await notify(deps, ids, {
      title: msg('Te falta pagar tu parte de {title}', { title: testing.title }),
      link,
    });
  } else {
    ids = [...new Set(rows.map((r) => r.accountId).filter((id): id is string => Boolean(id)))];
    const pot = (await potOf(deps, [testing.id])).get(testing.id) ?? 0;
    await notify(deps, ids, {
      title: msg('Faltan {missing} para {title}', {
        missing: `${formatCents(missingForNextTier(pot, testing.tiers))} ${gb.currency}`,
        title: testing.title,
      }),
      body: msg('Si puedes, aporta algo más desde la página de testings.'),
      link,
    });
  }
  return ids.length;
}

/**
 * Cancels a testing: unpaid parts are cancelled; paid ones are owed back
 * (a testing-only order is cancelled; a fee inside a product order is
 * credited on that order). Everyone in it is told.
 */
export async function cancelTesting(deps: Deps, gb: Gb, testing: Testing, reason: string) {
  if (testing.status === 'cancelled' || testing.status === 'reported') {
    throw ApiError.conflict('testing_done', 'Este testing ya no se puede cancelar.');
  }
  const entries = await deps.db
    .select({ entry: testingEntries, order: orders })
    .from(testingEntries)
    .innerJoin(orders, eq(orders.id, testingEntries.orderId))
    .where(eq(testingEntries.testingId, testing.id));
  await deps.db.transaction(async (tx) => {
    await tx.update(testings).set({ status: 'cancelled' }).where(eq(testings.id, testing.id));
    for (const { entry, order } of entries) {
      if (order.status === 'cancelled') continue;
      const lines = await tx.select().from(orderItems).where(eq(orderItems.orderId, order.id));
      const onlyTesting = lines.every((l) => l.variantId === null && l.lineCents >= 0) && lines.length === 1;
      if (onlyTesting && order.status !== 'shipped') {
        await tx
          .update(orders)
          .set({ status: 'cancelled', cancelledAt: deps.now(), cancelReason: 'Testing cancelado' })
          .where(eq(orders.id, order.id));
      } else {
        await creditOrder(
          tx,
          order,
          {
            name: 'Testing cancelado',
            nameEn: 'Testing cancelled',
            detail: testing.title,
            cents: entry.amountCents,
          },
          deps.now(),
        );
      }
    }
  });
  const people = [...new Set(entries.map((e) => e.entry.accountId))].filter(Boolean) as string[];
  await notify(deps, people, {
    title: msg('Se ha cancelado el testing {title}', { title: testing.title }),
    body: reason,
    link: `/gb/${gb.slug}/testings`,
  });
}

/**
 * The drawn donor gave a unit to the lab: its price comes off their order of
 * that product (or is owed back if it is paid).
 */
export async function settleDonation(deps: Deps, testing: Testing) {
  if (!testing.draw) throw ApiError.conflict('not_drawn', 'Primero haz el sorteo.');
  if (testing.settledAt) throw ApiError.conflict('settled', 'El vial ya está devuelto.');
  if (!testing.productId)
    throw ApiError.conflict('no_product', 'Este testing no va unido a ningún producto.');
  const [winner] = await deps.db
    .select()
    .from(testingEntries)
    .where(eq(testingEntries.id, testing.draw.winner));
  if (!winner?.accountId) throw ApiError.conflict('no_winner', 'No se encuentra a quien le tocó.');
  const [line] = await deps.db
    .select({ order: orders, line: orderItems })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .innerJoin(productVariants, eq(productVariants.id, orderItems.variantId))
    .where(
      and(
        eq(orders.gbId, testing.gbId),
        eq(orders.accountId, winner.accountId),
        ne(orders.status, 'cancelled'),
        eq(productVariants.productId, testing.productId),
      ),
    )
    .orderBy(asc(orderItems.unitPriceCents))
    .limit(1);
  if (!line) throw ApiError.conflict('no_order', 'Quien ganó el sorteo no tiene pedido de este producto.');
  const order = await deps.db.transaction(async (tx) => {
    const done = await tx
      .update(testings)
      .set({ settledAt: deps.now() })
      .where(and(eq(testings.id, testing.id), isNull(testings.settledAt)))
      .returning({ id: testings.id });
    if (done.length === 0) throw ApiError.conflict('settled', 'El vial ya está devuelto.');
    return creditOrder(
      tx,
      line.order,
      {
        name: 'Unidad donada al laboratorio',
        nameEn: 'Unit given to the lab',
        detail: `${line.line.productName} (${line.line.variantName})`,
        cents: line.line.unitPriceCents,
      },
      deps.now(),
    );
  });
  await notify(deps, [winner.accountId], {
    title: msg('Gracias por donar al testing {title}', { title: testing.title }),
    body: msg('Te descontamos la unidad del pedido #{number}.', { number: order.number }),
    link: `/pedidos/${order.id}`,
  });
  return order;
}
