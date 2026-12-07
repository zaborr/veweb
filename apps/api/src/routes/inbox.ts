import { accounts, broadcasts, notifications, orders, platformSettings } from '@veweb/db';
import { and, count, desc, eq, inArray, isNull, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { requireElevated } from '../auth/guards';
import { requireAccount } from '../auth/session';
import type { AppEnv } from '../context';
import { ApiError } from '../lib/errors';
import { idParam, readBody } from '../lib/validate';
import { publicAccount } from '../services/accounts';
import { audit } from '../services/audit';
import { managedGb } from '../services/gbs';
import { buyerOf, buyersOf } from '../services/buyers';
import { notify } from '../services/notify';

/** The inbox, account preferences and what every page shows (banner). */
export function inboxRoutes() {
  const app = new Hono<AppEnv>();

  /** Public: the site's name and banner, shown before signing in too. */
  app.get('/site', async (c) => {
    const deps = c.get('deps');
    const [settings] = await deps.db.select().from(platformSettings).where(eq(platformSettings.id, 1));
    return c.json({ name: deps.config.SITE_NAME, banner: settings?.banner ?? null });
  });

  app.get('/inbox', async (c) => {
    const account = requireAccount(c);
    const db = c.get('deps').db;
    const [rows, [unread]] = await Promise.all([
      db
        .select()
        .from(notifications)
        .where(eq(notifications.accountId, account.id))
        .orderBy(desc(notifications.createdAt))
        .limit(100),
      db
        .select({ n: count() })
        .from(notifications)
        .where(and(eq(notifications.accountId, account.id), isNull(notifications.readAt))),
    ]);
    return c.json({
      unread: unread?.n ?? 0,
      messages: rows.map((n) => ({
        id: n.id,
        title: n.title,
        body: n.body,
        link: n.link,
        read: n.readAt !== null,
        createdAt: n.createdAt,
      })),
    });
  });

  app.post('/inbox/read', async (c) => {
    const account = requireAccount(c);
    const deps = c.get('deps');
    await deps.db
      .update(notifications)
      .set({ readAt: deps.now() })
      .where(and(eq(notifications.accountId, account.id), isNull(notifications.readAt)));
    return c.body(null, 204);
  });

  /** Email notices on or off, and the security phrase shown on every page. */
  app.patch('/account', async (c) => {
    const account = requireAccount(c);
    const deps = c.get('deps');
    const body = await readBody(
      c,
      z
        .object({
          emailNotifications: z.boolean(),
          securityPhrase: z.string().trim().max(60, 'Como mucho 60 caracteres.').nullable(),
          language: z.enum(['es', 'en', 'it', 'pt']),
        })
        .partial(),
    );
    const [updated] = await deps.db.update(accounts).set(body).where(eq(accounts.id, account.id)).returning();
    return c.json({ account: publicAccount(updated ?? account) });
  });

  return app;
}

/** Messages from a GB's admins to its buyers. */
export function staffBroadcastRoutes() {
  const app = new Hono<AppEnv>();

  app.use('/*', async (c, next) => {
    requireElevated(c);
    await next();
  });

  app.get('/gbs/:id/broadcasts', async (c) => {
    const deps = c.get('deps');
    const gb = await managedGb(deps, requireElevated(c), idParam(c.req.param('id')));
    const rows = await deps.db
      .select()
      .from(broadcasts)
      .where(eq(broadcasts.gbId, gb.id))
      .orderBy(desc(broadcasts.createdAt))
      .limit(50);
    return c.json({ broadcasts: rows });
  });

  /** The GB's buyers, one per person. */
  app.get('/gbs/:id/buyers', async (c) => {
    const deps = c.get('deps');
    const gb = await managedGb(deps, requireElevated(c), idParam(c.req.param('id')));
    return c.json({ buyers: await buyersOf(deps, gb) });
  });

  app.get('/gbs/:id/buyers/:accountId', async (c) => {
    const deps = c.get('deps');
    const gb = await managedGb(deps, requireElevated(c), idParam(c.req.param('id')));
    return c.json(await buyerOf(deps, gb, idParam(c.req.param('accountId'))));
  });

  /** A message to one buyer: their inbox, and the usual email notice. */
  app.post('/gbs/:id/buyers/:accountId/message', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const { buyer } = await buyerOf(deps, gb, idParam(c.req.param('accountId')));
    const body = await readBody(
      c,
      z.object({
        title: z.string().trim().min(3, 'Escribe un título corto.').max(120),
        body: z.string().trim().min(3, 'Escribe el mensaje.').max(4000),
      }),
    );
    await notify(deps, [buyer.id], { title: `${gb.name}: ${body.title}`, body: body.body });
    await audit(deps, actor, 'buyer.message', { gbId: gb.id, type: 'account', id: buyer.id });
    return c.body(null, 204);
  });

  app.post('/gbs/:id/broadcasts', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const body = await readBody(
      c,
      z.object({
        title: z.string().trim().min(3, 'Escribe un título corto.').max(120),
        body: z.string().trim().min(3, 'Escribe el mensaje.').max(4000),
        audience: z.enum(['buyers', 'paid']),
      }),
    );
    const rows = await deps.db
      .selectDistinct({ accountId: orders.accountId })
      .from(orders)
      .where(
        and(
          eq(orders.gbId, gb.id),
          body.audience === 'paid'
            ? inArray(orders.status, ['paid', 'shipped'])
            : ne(orders.status, 'cancelled'),
        ),
      );
    const recipients = rows.map((r) => r.accountId);
    if (recipients.length === 0)
      throw ApiError.badRequest('no_recipients', 'Este GB todavía no tiene compradores a quienes escribir.');
    const sent = await notify(
      deps,
      recipients,
      { title: `${gb.name}: ${body.title}`, body: body.body },
      true,
    );
    const [row] = await deps.db
      .insert(broadcasts)
      .values({ gbId: gb.id, ...body, recipients: sent, sentBy: actor.isRoot ? null : actor.id })
      .returning();
    await audit(deps, actor, 'broadcast.send', {
      gbId: gb.id,
      type: 'broadcast',
      id: row?.id,
      details: { recipients: sent },
    });
    return c.json({ broadcast: row }, 201);
  });

  return app;
}
