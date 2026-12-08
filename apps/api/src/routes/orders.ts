import { addresses, cartItems, gbs, orders, paymentMethods, shippingZones } from '@veweb/db';
import { bodyLimit } from 'hono/body-limit';
import { saveLabel } from '../services/files';
import { and, count, eq, sum } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { requireElevated } from '../auth/guards';
import { requireAccount } from '../auth/session';
import type { Account, AppEnv, Deps } from '../context';
import { gbManagers, notify } from '../services/notify';
import { ApiError } from '../lib/errors';
import { requestLang } from '../lib/lang';
import { localized, msg } from '@veweb/domain';
import { idParam, readBody } from '../lib/validate';
import { audit } from '../services/audit';
import { gbForAccount, managedGb, type Gb } from '../services/gbs';
import {
  addressBody,
  addressesOf,
  cancelOrder,
  cartFor,
  setOrderAddress,
  cartOf,
  orderView,
  ordersOf,
  ownOrder,
  placeOrder,
  saveAddress,
  setCartQuantity,
} from '../services/orders';
import { methodBody, methodsOf, zoneBody, zonesOf } from '../services/setup';
import { requestChange, withdrawChange } from '../services/changes';

/** Addresses, carts and orders of the signed-in customer. */
/**
 * Every change to where the money goes reaches everyone who runs the GB:
 * its admins and the superadmins, in their inbox (and the usual email notice).
 */
async function tellManagers(
  deps: Deps,
  gb: Gb,
  actor: Account,
  change: 'added' | 'on' | 'off',
  method: typeof paymentMethods.$inferSelect,
) {
  const what =
    method.kind === 'crypto'
      ? `${method.token ?? ''} · ${method.chain ?? ''} · ${method.address ?? ''}`
      : (method.name ?? '');
  const body = {
    added: msg('{who} ha añadido esta forma de pago: {what}', { who: actor.email ?? '', what }),
    on: msg('{who} ha activado esta forma de pago: {what}', { who: actor.email ?? '', what }),
    off: msg('{who} ha desactivado esta forma de pago: {what}', { who: actor.email ?? '', what }),
  }[change];
  await notify(deps, await gbManagers(deps, gb.id), {
    title: msg('Cambio en las formas de pago de {gb}', { gb: gb.name }),
    body,
    link: `/staff/gb/${gb.id}/envio-y-pagos`,
  });
}

export function customerOrderRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/addresses', async (c) =>
    c.json({ addresses: await addressesOf(c.get('deps'), requireAccount(c)) }),
  );

  app.post('/addresses', async (c) => {
    const body = await readBody(c, addressBody);
    const id = await saveAddress(c.get('deps'), requireAccount(c), body);
    return c.json({ id }, 201);
  });

  app.put('/addresses/:id', async (c) => {
    const body = await readBody(c, addressBody);
    await saveAddress(c.get('deps'), requireAccount(c), body, idParam(c.req.param('id')));
    return c.body(null, 204);
  });

  app.delete('/addresses/:id', async (c) => {
    const account = requireAccount(c);
    await c
      .get('deps')
      .db.delete(addresses)
      .where(and(eq(addresses.id, idParam(c.req.param('id'))), eq(addresses.accountId, account.id)));
    return c.body(null, 204);
  });

  /** Which GBs have something in the cart, for the cart tab. */
  app.get('/cart', async (c) => {
    const account = requireAccount(c);
    const rows = await c
      .get('deps')
      .db.select({
        slug: gbs.slug,
        name: gbs.name,
        nameEn: gbs.nameEn,
        lines: count(),
        units: sum(cartItems.quantity),
      })
      .from(cartItems)
      .innerJoin(gbs, eq(gbs.id, cartItems.gbId))
      .where(eq(cartItems.accountId, account.id))
      .groupBy(gbs.slug, gbs.name, gbs.nameEn);
    const lang = requestLang(c);
    return c.json({
      carts: rows.map(({ nameEn, ...r }) => ({
        ...r,
        name: localized(lang, r.name, nameEn),
        units: Number(r.units ?? 0),
      })),
    });
  });

  app.get('/gbs/:slug/cart', async (c) => {
    const deps = c.get('deps');
    const account = requireAccount(c);
    const { gb } = await gbForAccount(deps, account, c.req.param('slug'));
    return c.json({ cart: cartFor(await cartOf(deps, account, gb), requestLang(c)) });
  });

  app.put('/gbs/:slug/cart/:variantId', async (c) => {
    const deps = c.get('deps');
    const account = requireAccount(c);
    const { gb } = await gbForAccount(deps, account, c.req.param('slug'));
    const body = await readBody(
      c,
      z.object({ quantity: z.number().int().min(0).max(1000, 'Como mucho 1000 unidades.') }),
    );
    await setCartQuantity(deps, account, gb, idParam(c.req.param('variantId')), body.quantity);
    return c.json({ cart: cartFor(await cartOf(deps, account, gb), requestLang(c)) });
  });

  app.post('/gbs/:slug/orders', async (c) => {
    const deps = c.get('deps');
    const account = requireAccount(c);
    const { gb } = await gbForAccount(deps, account, c.req.param('slug'));
    const body = await readBody(
      c,
      z.object({
        zoneId: z.uuid().nullable().optional(),
        addressId: z.uuid().nullable().optional(),
        acceptTerms: z.boolean().optional(),
        extra: z.array(z.string().max(500)).max(10).optional(),
      }),
    );
    const order = await placeOrder(deps, account, gb, body);
    return c.json({ order: await orderView(deps, order, true, requestLang(c)) }, 201);
  });

  app.get('/orders', async (c) => {
    const deps = c.get('deps');
    const rows = await ordersOf(deps, requireAccount(c));
    return c.json({
      orders: rows.map((o) => ({
        id: o.id,
        number: o.number,
        gbId: o.gbId,
        status: o.status,
        totalCents: o.totalCents,
        currency: o.currency,
        createdAt: o.createdAt,
      })),
    });
  });

  /** The customer asks to change the products; an admin approves or rejects it. */
  app.post('/orders/:id/change', async (c) => {
    const deps = c.get('deps');
    const account = requireAccount(c);
    const order = await ownOrder(deps, account, idParam(c.req.param('id')));
    const body = await readBody(
      c,
      z.object({
        items: z
          .array(
            z.object({
              variantId: z.uuid(),
              quantity: z.number().int().min(1).max(1000, 'Como mucho 1000 unidades.'),
            }),
          )
          .max(100),
      }),
    );
    const [gb] = await deps.db.select().from(gbs).where(eq(gbs.id, order.gbId));
    if (!gb) throw ApiError.notFound('Este GB no existe o no tienes acceso.');
    await requestChange(deps, gb, order, body.items);
    const updated = await ownOrder(deps, account, order.id);
    return c.json({
      order: await orderView(deps, updated, updated.status === 'awaiting_payment', requestLang(c)),
    });
  });

  app.delete('/orders/:id/change', async (c) => {
    const deps = c.get('deps');
    const account = requireAccount(c);
    const order = await ownOrder(deps, account, idParam(c.req.param('id')));
    await withdrawChange(deps, order);
    return c.body(null, 204);
  });

  /** The customer's own shipping label, when the organisers asked for it. */
  app.post(
    '/orders/:id/label',
    bodyLimit({
      maxSize: 21 * 1024 * 1024,
      onError: () => {
        throw ApiError.badRequest('file_too_big', 'El archivo pesa demasiado: el máximo son 20 MB.');
      },
    }),
    async (c) => {
      const deps = c.get('deps');
      const account = requireAccount(c);
      const order = await ownOrder(deps, account, idParam(c.req.param('id')));
      if (!order.labelRequestedAt || order.status === 'shipped' || order.status === 'cancelled') {
        throw ApiError.conflict('no_label', 'Este pedido no necesita etiqueta.');
      }
      const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
      const file = form.file;
      if (!(file instanceof File)) throw ApiError.badRequest('no_file', 'Elige el archivo de la etiqueta.');
      const row = await saveLabel(deps, account, order.gbId, new Uint8Array(await file.arrayBuffer()));
      await deps.db.update(orders).set({ labelFileId: row.id }).where(eq(orders.id, order.id));
      const [gb] = await deps.db.select().from(gbs).where(eq(gbs.id, order.gbId));
      await notify(deps, await gbManagers(deps, order.gbId), {
        title: msg('{gb}: ya está la etiqueta del pedido #{number}', {
          gb: gb?.name ?? '',
          number: order.number,
        }),
        link: `/staff/gb/${order.gbId}/pedido/${order.id}`,
      });
      return c.body(null, 204);
    },
  );

  app.put('/orders/:id/address', async (c) => {
    const deps = c.get('deps');
    const account = requireAccount(c);
    const order = await ownOrder(deps, account, idParam(c.req.param('id')));
    const body = await readBody(c, z.object({ addressId: z.uuid() }));
    await setOrderAddress(deps, account, order, body.addressId);
    const updated = await ownOrder(deps, account, order.id);
    return c.json({
      order: await orderView(deps, updated, updated.status === 'awaiting_payment', requestLang(c)),
    });
  });

  app.get('/orders/:id', async (c) => {
    const deps = c.get('deps');
    const order = await ownOrder(deps, requireAccount(c), idParam(c.req.param('id')));
    return c.json({
      order: await orderView(deps, order, order.status === 'awaiting_payment', requestLang(c)),
    });
  });

  app.post('/orders/:id/cancel', async (c) => {
    const deps = c.get('deps');
    const order = await ownOrder(deps, requireAccount(c), idParam(c.req.param('id')));
    await cancelOrder(deps, order, 'Cancelado por el cliente');
    return c.body(null, 204);
  });

  return app;
}

/** Shipping zones and payment methods of a GB (admins, app code). */
export function staffSetupRoutes() {
  const app = new Hono<AppEnv>();

  app.use('/*', async (c, next) => {
    requireElevated(c);
    await next();
  });

  app.get('/gbs/:id/zones', async (c) => {
    const deps = c.get('deps');
    const gb = await managedGb(deps, requireElevated(c), idParam(c.req.param('id')));
    return c.json({ zones: await zonesOf(deps, gb.id) });
  });

  app.post('/gbs/:id/zones', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const body = await readBody(c, zoneBody);
    const [zone] = await deps.db
      .insert(shippingZones)
      .values({ ...body, gbId: gb.id })
      .returning();
    await audit(deps, actor, 'zone.create', { gbId: gb.id, type: 'zone', id: zone?.id });
    return c.json({ zone }, 201);
  });

  app.put('/gbs/:id/zones/:zoneId', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const body = await readBody(c, zoneBody);
    const [zone] = await deps.db
      .update(shippingZones)
      .set(body)
      .where(and(eq(shippingZones.id, idParam(c.req.param('zoneId'))), eq(shippingZones.gbId, gb.id)))
      .returning();
    if (!zone) throw ApiError.notFound('Esta zona no existe.');
    await audit(deps, actor, 'zone.update', { gbId: gb.id, type: 'zone', id: zone.id });
    return c.json({ zone });
  });

  app.delete('/gbs/:id/zones/:zoneId', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    await deps.db
      .delete(shippingZones)
      .where(and(eq(shippingZones.id, idParam(c.req.param('zoneId'))), eq(shippingZones.gbId, gb.id)));
    await audit(deps, actor, 'zone.delete', { gbId: gb.id, type: 'zone', id: c.req.param('zoneId') });
    return c.body(null, 204);
  });

  app.get('/gbs/:id/methods', async (c) => {
    const deps = c.get('deps');
    const gb = await managedGb(deps, requireElevated(c), idParam(c.req.param('id')));
    return c.json({ methods: await methodsOf(deps, gb.id) });
  });

  app.post('/gbs/:id/methods', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const body = await readBody(c, methodBody);
    const [method] = await deps.db
      .insert(paymentMethods)
      .values({ ...body, gbId: gb.id })
      .returning();
    // A wallet change is the first thing to check if money goes missing.
    await audit(deps, actor, 'method.create', { gbId: gb.id, type: 'method', id: method?.id, details: body });
    if (method) await tellManagers(deps, gb, actor, 'added', method);
    return c.json({ method }, 201);
  });

  app.patch('/gbs/:id/methods/:methodId', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const body = await readBody(c, z.object({ active: z.boolean() }));
    const [method] = await deps.db
      .update(paymentMethods)
      .set(body)
      .where(and(eq(paymentMethods.id, idParam(c.req.param('methodId'))), eq(paymentMethods.gbId, gb.id)))
      .returning();
    if (!method) throw ApiError.notFound('Esta forma de pago no existe.');
    await audit(deps, actor, 'method.update', { gbId: gb.id, type: 'method', id: method.id, details: body });
    await tellManagers(deps, gb, actor, body.active ? 'on' : 'off', method);
    return c.json({ method });
  });

  return app;
}
