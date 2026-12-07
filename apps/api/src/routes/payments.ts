import { isLang, msg } from '@veweb/domain';
import { EXPORT_SCOPES, exportOrders } from '../services/export';
import { markRefunded, refundsOf } from '../services/refunds';
import { approveChange, rejectChange } from '../services/changes';
import { readFileOfKind } from '../services/files';
import { accounts, orders } from '@veweb/db';
import { and, count, desc, eq, inArray, lt, sql, sum } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { requireElevated } from '../auth/guards';
import { requireAccount } from '../auth/session';
import type { AppEnv } from '../context';
import { ApiError } from '../lib/errors';
import { requestLang } from '../lib/lang';
import { idParam, readBody } from '../lib/validate';
import { audit } from '../services/audit';
import { accountByEmail, managedGb } from '../services/gbs';
import { cancelOrder, createOrderFor, deleteOrder, orderView, ownOrder } from '../services/orders';
import { notify } from '../services/notify';
import {
  acceptPayment,
  paymentsOf,
  paymentsToReview,
  recheckPayment,
  rejectPayment,
  reportPayment,
} from '../services/payments';

const STATUSES = ['awaiting_payment', 'payment_review', 'paid', 'shipped', 'cancelled'] as const;

/** A customer reports how they paid. */
export function customerPaymentRoutes() {
  const app = new Hono<AppEnv>();
  app.post('/orders/:id/payments', async (c) => {
    const deps = c.get('deps');
    const account = requireAccount(c);
    const order = await ownOrder(deps, account, idParam(c.req.param('id')));
    const body = await readBody(
      c,
      z.object({
        methodId: z.uuid({ error: 'Elige cómo has pagado.' }),
        txHash: z.string().max(200).optional(),
        reference: z.string().max(300).optional(),
      }),
    );
    const payment = await reportPayment(deps, account, order, body);
    return c.json({ payment: { id: payment.id, check: payment.check } }, 201);
  });
  return app;
}

/** Orders and payments of a GB, for its admins (app code required). */
export function staffOrderRoutes() {
  const app = new Hono<AppEnv>();

  app.use('/*', async (c, next) => {
    requireElevated(c);
    await next();
  });

  /** The numbers on top of the GB panel. */
  app.get('/gbs/:id/summary', async (c) => {
    const deps = c.get('deps');
    const gb = await managedGb(deps, requireElevated(c), idParam(c.req.param('id')));
    const rows = await deps.db
      .select({
        status: orders.status,
        n: count(),
        total: sum(orders.totalCents),
        paid: sum(orders.paidCents),
      })
      .from(orders)
      .where(eq(orders.gbId, gb.id))
      .groupBy(orders.status);
    const by = (status: string) => rows.find((r) => r.status === status);
    const live = rows.filter((r) => r.status !== 'cancelled');
    const [old] = await deps.db
      .select({ n: count() })
      .from(orders)
      .where(
        and(
          eq(orders.gbId, gb.id),
          eq(orders.status, 'awaiting_payment'),
          lt(orders.createdAt, new Date(deps.now().getTime() - 48 * 3600 * 1000)),
        ),
      );
    return c.json({
      paymentsToReview: (await paymentsToReview(deps, gb.id)).length,
      toShip: by('paid')?.n ?? 0,
      orderedCents: live.reduce((s, r) => s + Number(r.total ?? 0), 0),
      paidCents: live.reduce((s, r) => s + Number(r.paid ?? 0), 0),
      unpaidOver48h: old?.n ?? 0,
      toRefund: (await refundsOf(deps, gb)).length,
    });
  });

  app.get('/gbs/:id/orders', async (c) => {
    const deps = c.get('deps');
    const gb = await managedGb(deps, requireElevated(c), idParam(c.req.param('id')));
    const status = c.req.query('estado');
    const filter = STATUSES.find((s) => s === status);
    const q = c.req.query('buscar')?.trim().toLowerCase();
    const rows = await deps.db
      .select({ order: orders, email: accounts.email })
      .from(orders)
      .leftJoin(accounts, eq(accounts.id, orders.accountId))
      .where(
        and(
          eq(orders.gbId, gb.id),
          filter ? eq(orders.status, filter) : undefined,
          q
            ? sql`(${orders.number}::text = ${q.replace(/^#/, '')} or ${accounts.email} like ${`%${q}%`})`
            : undefined,
        ),
      )
      .orderBy(desc(orders.createdAt))
      .limit(200);
    return c.json({
      orders: rows.map(({ order, email }) => ({
        id: order.id,
        number: order.number,
        email: email ?? null,
        status: order.status,
        totalCents: order.totalCents,
        paidCents: order.paidCents,
        currency: order.currency,
        createdAt: order.createdAt,
      })),
    });
  });

  /** An order made by the organisers for someone; they are told and pay it as usual. */
  app.post('/gbs/:id/orders', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const body = await readBody(
      c,
      z.object({
        email: z.email({ error: 'Escribe un correo válido.' }),
        items: z
          .array(
            z.object({
              variantId: z.uuid(),
              quantity: z.number().int().min(1).max(1000, 'Como mucho 1000 unidades.'),
            }),
          )
          .max(100),
        zoneId: z.uuid().nullable().optional(),
      }),
    );
    const account = await accountByEmail(deps, body.email);
    const order = await createOrderFor(deps, gb, account, body);
    await audit(deps, actor, 'order.create', { gbId: gb.id, type: 'order', id: order.id });
    await notify(deps, [account.id], {
      title: msg('{gb}: te han preparado el pedido #{number}', { gb: gb.name, number: order.number }),
      body: msg('Revísalo y págalo como siempre.'),
      link: `/pedidos/${order.id}`,
    });
    return c.json({ order: { id: order.id, number: order.number } }, 201);
  });

  /** Money to give back: cancelled after paying, or paid too much. */
  app.get('/gbs/:id/refunds', async (c) => {
    const deps = c.get('deps');
    const gb = await managedGb(deps, requireElevated(c), idParam(c.req.param('id')));
    return c.json({ refunds: await refundsOf(deps, gb) });
  });

  app.post('/gbs/:id/orders/:orderId/refund', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const body = await readBody(c, z.object({ amountCents: z.number().int().positive().optional() }));
    await markRefunded(deps, actor, gb, idParam(c.req.param('orderId')), body.amountCents);
    return c.body(null, 204);
  });

  /** The orders as a file (Excel, CSV) or as text to paste into a spreadsheet. */
  app.get('/gbs/:id/export', async (c) => {
    const deps = c.get('deps');
    const gb = await managedGb(deps, requireElevated(c), idParam(c.req.param('id')));
    const scope = EXPORT_SCOPES.find((s) => s === c.req.query('que')) ?? 'todos';
    const format = (['xlsx', 'csv', 'tsv'] as const).find((f) => f === c.req.query('formato')) ?? 'xlsx';
    const asked = c.req.query('idioma');
    const lang = isLang(asked) ? asked : requestLang(c);
    const file = await exportOrders(deps, gb, scope, format, lang);
    await audit(deps, requireElevated(c), 'orders.export', { gbId: gb.id, details: { scope, format } });
    return c.body(new Uint8Array(file.body), 200, {
      'content-type': file.type,
      'content-disposition': `attachment; filename="${file.filename}"`,
      'cache-control': 'no-store',
    });
  });

  app.get('/gbs/:id/orders/:orderId', async (c) => {
    const deps = c.get('deps');
    const gb = await managedGb(deps, requireElevated(c), idParam(c.req.param('id')));
    const [row] = await deps.db
      .select({ order: orders, email: accounts.email })
      .from(orders)
      .leftJoin(accounts, eq(accounts.id, orders.accountId))
      .where(and(eq(orders.id, idParam(c.req.param('orderId'))), eq(orders.gbId, gb.id)));
    if (!row) throw ApiError.notFound('Este pedido no existe.');
    return c.json({
      order: { ...(await orderView(deps, row.order, false, requestLang(c))), email: row.email },
      payments: await paymentsOf(deps, [row.order.id]),
    });
  });

  app.get('/gbs/:id/payments', async (c) => {
    const deps = c.get('deps');
    const gb = await managedGb(deps, requireElevated(c), idParam(c.req.param('id')));
    const list = await paymentsToReview(deps, gb.id);
    const ids = [...new Set(list.map((p) => p.orderId))];
    const info =
      ids.length === 0
        ? []
        : await deps.db
            .select({
              id: orders.id,
              number: orders.number,
              email: accounts.email,
              currency: orders.currency,
            })
            .from(orders)
            .leftJoin(accounts, eq(accounts.id, orders.accountId))
            .where(inArray(orders.id, ids));
    return c.json({
      payments: list.map((p) => ({ ...p, order: info.find((o) => o.id === p.orderId) ?? null })),
    });
  });

  app.post('/gbs/:id/orders/:orderId/change/approve', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    await approveChange(deps, actor, gb, idParam(c.req.param('orderId')));
    return c.body(null, 204);
  });

  app.post('/gbs/:id/orders/:orderId/change/reject', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const body = await readBody(
      c,
      z.object({ note: z.string().trim().min(3, 'Explica el motivo.').max(500) }),
    );
    await rejectChange(deps, actor, gb, idParam(c.req.param('orderId')), body.note);
    return c.body(null, 204);
  });

  /** Asks the customer for their own shipping label; they upload it on the order. */
  app.post('/gbs/:id/orders/:orderId/label-request', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const [order] = await deps.db
      .update(orders)
      .set({ labelRequestedAt: deps.now() })
      .where(
        and(
          eq(orders.id, idParam(c.req.param('orderId'))),
          eq(orders.gbId, gb.id),
          inArray(orders.status, ['awaiting_payment', 'payment_review', 'paid']),
        ),
      )
      .returning();
    if (!order) throw ApiError.conflict('not_open', 'Este pedido ya está enviado o cancelado.');
    await audit(deps, actor, 'order.label.request', { gbId: gb.id, type: 'order', id: order.id });
    await notify(deps, [order.accountId], {
      title: msg('Sube tu etiqueta de envío para el pedido #{number}', { number: order.number }),
      link: `/pedidos/${order.id}`,
    });
    return c.body(null, 204);
  });

  app.get('/gbs/:id/orders/:orderId/label', async (c) => {
    const deps = c.get('deps');
    const gb = await managedGb(deps, requireElevated(c), idParam(c.req.param('id')));
    const [order] = await deps.db
      .select()
      .from(orders)
      .where(and(eq(orders.id, idParam(c.req.param('orderId'))), eq(orders.gbId, gb.id)));
    if (!order?.labelFileId) throw ApiError.notFound();
    const { row, bytes } = await readFileOfKind(deps, order.labelFileId, 'label');
    return c.body(new Uint8Array(bytes), 200, {
      'content-type': row.mime,
      'content-disposition': `attachment; filename="etiqueta-${order.number}.${row.mime === 'application/pdf' ? 'pdf' : 'jpg'}"`,
      'cache-control': 'private, no-store',
    });
  });

  app.post('/payments/:paymentId/recheck', async (c) => {
    await recheckPayment(c.get('deps'), requireElevated(c), idParam(c.req.param('paymentId')));
    return c.body(null, 204);
  });

  app.delete('/gbs/:id/orders/:orderId', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const order = await deleteOrder(deps, gb, idParam(c.req.param('orderId')));
    await audit(deps, actor, 'order.delete', {
      gbId: gb.id,
      type: 'order',
      id: order.id,
      details: { number: order.number },
    });
    return c.body(null, 204);
  });

  app.post('/payments/:paymentId/accept', async (c) => {
    const body = await readBody(
      c,
      z.object({
        amountCents: z.number().int().positive('El importe tiene que ser mayor que cero.').optional(),
      }),
    );
    await acceptPayment(
      c.get('deps'),
      requireElevated(c),
      idParam(c.req.param('paymentId')),
      body.amountCents,
    );
    return c.body(null, 204);
  });

  app.post('/payments/:paymentId/reject', async (c) => {
    const body = await readBody(
      c,
      z.object({ note: z.string().trim().min(3, 'Explica en pocas palabras qué falla.').max(500) }),
    );
    await rejectPayment(c.get('deps'), requireElevated(c), idParam(c.req.param('paymentId')), body.note);
    return c.body(null, 204);
  });

  app.post('/gbs/:id/orders/:orderId/ship', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const body = await readBody(
      c,
      z.object({
        tracking: z.string().trim().max(100).optional(),
        carrier: z.string().trim().max(60).optional(),
      }),
    );
    const [order] = await deps.db
      .update(orders)
      .set({
        status: 'shipped',
        shippedAt: deps.now(),
        tracking: body.tracking || null,
        carrier: body.carrier || null,
      })
      .where(
        and(
          eq(orders.id, idParam(c.req.param('orderId'))),
          eq(orders.gbId, gb.id),
          eq(orders.status, 'paid'),
        ),
      )
      .returning();
    if (!order) throw ApiError.conflict('not_paid', 'Solo se envían pedidos pagados.');
    await audit(deps, actor, 'order.ship', { gbId: gb.id, type: 'order', id: order.id });
    await notify(deps, [order.accountId], {
      title: msg('Tu pedido #{number} está enviado', { number: order.number }),
      body: order.tracking ? msg('Número de seguimiento: {tracking}', { tracking: order.tracking }) : '',
      link: `/pedidos/${order.id}`,
    });
    return c.body(null, 204);
  });

  /** Corrects the carrier or tracking number of a shipped order. */
  app.put('/gbs/:id/orders/:orderId/tracking', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const body = await readBody(
      c,
      z.object({ tracking: z.string().trim().max(100), carrier: z.string().trim().max(60) }),
    );
    const [order] = await deps.db
      .update(orders)
      .set({ tracking: body.tracking || null, carrier: body.carrier || null })
      .where(
        and(
          eq(orders.id, idParam(c.req.param('orderId'))),
          eq(orders.gbId, gb.id),
          eq(orders.status, 'shipped'),
        ),
      )
      .returning({ id: orders.id });
    if (!order) throw ApiError.conflict('not_shipped', 'Solo se corrige el seguimiento de pedidos enviados.');
    await audit(deps, actor, 'order.tracking', { gbId: gb.id, type: 'order', id: order.id, details: body });
    return c.body(null, 204);
  });

  app.post('/gbs/:id/orders/:orderId/cancel', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const body = await readBody(
      c,
      z.object({ reason: z.string().trim().min(3, 'Explica el motivo.').max(300) }),
    );
    const [order] = await deps.db
      .select()
      .from(orders)
      .where(and(eq(orders.id, idParam(c.req.param('orderId'))), eq(orders.gbId, gb.id)));
    if (!order) throw ApiError.notFound('Este pedido no existe.');
    await cancelOrder(deps, order, body.reason);
    await audit(deps, actor, 'order.cancel', { gbId: gb.id, type: 'order', id: order.id, details: body });
    await notify(deps, [order.accountId], {
      title: msg('El pedido #{number} se ha cancelado', { number: order.number }),
      body: body.reason,
      link: `/pedidos/${order.id}`,
    });
    return c.body(null, 204);
  });

  return app;
}
