import { testingReports, testings } from '@veweb/db';
import { and, desc, eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { requireElevated } from '../auth/guards';
import { requireAccount } from '../auth/session';
import type { AppEnv } from '../context';
import { ApiError } from '../lib/errors';
import { idParam, readBody } from '../lib/validate';
import { audit } from '../services/audit';
import { readFileOfKind, saveReport } from '../services/files';
import { gbForAccount, managedGb } from '../services/gbs';
import { orderView } from '../services/orders';
import { requestLang } from '../lib/lang';
import {
  canReadReport,
  drawDonor,
  notifyParticipants,
  joinTesting,
  testingBody,
  testingForStaff,
  testingsForCustomer,
  cancelTesting,
  remindAboutTesting,
  settleDonation,
  topUpTesting,
} from '../services/testings';

/** Customers: the testings of a GB, joining one, opening its reports. */
export function customerTestingRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/gbs/:slug/testings', async (c) => {
    const deps = c.get('deps');
    const account = requireAccount(c);
    const { gb } = await gbForAccount(deps, account, c.req.param('slug'));
    return c.json({ testings: await testingsForCustomer(deps, account, gb, requestLang(c)) });
  });

  app.post('/gbs/:slug/testings/:testingId/join', async (c) => {
    const deps = c.get('deps');
    const account = requireAccount(c);
    const { gb } = await gbForAccount(deps, account, c.req.param('slug'));
    const body = await readBody(
      c,
      z.object({
        extraCents: z
          .number()
          .int()
          .min(0, 'La aportación no puede ser negativa.')
          .max(10_000_000)
          .default(0),
        volunteer: z.boolean().default(false),
      }),
    );
    const order = await joinTesting(deps, account, gb, idParam(c.req.param('testingId')), body);
    return c.json({ order: await orderView(deps, order, true) }, 201);
  });

  /** More for a testing whose pot falls short. */
  app.post('/gbs/:slug/testings/:testingId/topup', async (c) => {
    const deps = c.get('deps');
    const account = requireAccount(c);
    const { gb } = await gbForAccount(deps, account, c.req.param('slug'));
    const body = await readBody(
      c,
      z.object({ amountCents: z.number().int().min(1, 'Indica cuánto quieres aportar.').max(10_000_000) }),
    );
    const order = await topUpTesting(deps, account, gb, idParam(c.req.param('testingId')), body.amountCents);
    return c.json({ order: await orderView(deps, order, true, requestLang(c)) }, 201);
  });

  app.get('/reports/:fileId', async (c) => {
    const deps = c.get('deps');
    const account = requireAccount(c);
    const fileId = idParam(c.req.param('fileId'));
    if (!account.isSuperadmin && !(await canReadReport(deps, account, fileId))) {
      // Admins of the GB open it from the staff pages.
      throw ApiError.notFound();
    }
    const { row, bytes } = await readFileOfKind(deps, fileId, 'report');
    return c.body(new Uint8Array(bytes), 200, {
      'content-type': row.mime,
      'content-disposition': `attachment; filename="informe.${row.mime === 'application/pdf' ? 'pdf' : 'jpg'}"`,
      'cache-control': 'private, no-store',
    });
  });

  return app;
}

/** Admins: creating and running testings (app code required). */
export function staffTestingRoutes() {
  const app = new Hono<AppEnv>();

  app.use('/*', async (c, next) => {
    requireElevated(c);
    await next();
  });

  const testingOf = async (c: Context<AppEnv>) => {
    const deps = c.get('deps');
    const gb = await managedGb(deps, requireElevated(c), idParam(c.req.param('id')));
    const [testing] = await deps.db
      .select()
      .from(testings)
      .where(and(eq(testings.id, idParam(c.req.param('testingId'))), eq(testings.gbId, gb.id)));
    if (!testing) throw ApiError.notFound('Este testing no existe.');
    return { gb, testing };
  };

  app.get('/gbs/:id/testings', async (c) => {
    const deps = c.get('deps');
    const gb = await managedGb(deps, requireElevated(c), idParam(c.req.param('id')));
    const list = await deps.db
      .select()
      .from(testings)
      .where(eq(testings.gbId, gb.id))
      .orderBy(desc(testings.createdAt));
    return c.json({ testings: await Promise.all(list.map((t) => testingForStaff(deps, t))) });
  });

  app.post('/gbs/:id/testings', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const body = await readBody(c, testingBody);
    const [testing] = await deps.db
      .insert(testings)
      .values({ ...body, gbId: gb.id })
      .returning();
    await audit(deps, actor, 'testing.create', { gbId: gb.id, type: 'testing', id: testing?.id });
    return c.json({ testing }, 201);
  });

  app.get('/gbs/:id/testings/:testingId', async (c) => {
    const { testing } = await testingOf(c);
    return c.json({ testing: await testingForStaff(c.get('deps'), testing) });
  });

  app.patch('/gbs/:id/testings/:testingId', async (c) => {
    const deps = c.get('deps');
    const { gb, testing } = await testingOf(c);
    const body = await readBody(
      c,
      testingBody.partial().extend({ status: z.enum(['open', 'closed', 'reported']).optional() }),
    );
    const [updated] = await deps.db.update(testings).set(body).where(eq(testings.id, testing.id)).returning();
    await audit(deps, requireElevated(c), 'testing.update', { gbId: gb.id, type: 'testing', id: testing.id });
    return c.json({ testing: updated });
  });

  app.post('/gbs/:id/testings/:testingId/remind', async (c) => {
    const deps = c.get('deps');
    const { gb, testing } = await testingOf(c);
    const body = await readBody(c, z.object({ who: z.enum(['unpaid', 'participants', 'buyers']) }));
    const sent = await remindAboutTesting(deps, gb, testing, body.who);
    await audit(deps, requireElevated(c), 'testing.remind', {
      gbId: gb.id,
      type: 'testing',
      id: testing.id,
      details: { who: body.who, sent },
    });
    return c.json({ sent });
  });

  app.post('/gbs/:id/testings/:testingId/cancel', async (c) => {
    const deps = c.get('deps');
    const { gb, testing } = await testingOf(c);
    const body = await readBody(
      c,
      z.object({ reason: z.string().trim().min(3, 'Explica el motivo.').max(500) }),
    );
    await cancelTesting(deps, gb, testing, body.reason);
    await audit(deps, requireElevated(c), 'testing.cancel', { gbId: gb.id, type: 'testing', id: testing.id });
    return c.body(null, 204);
  });

  /** The drawn donor's unit comes off their order. */
  app.post('/gbs/:id/testings/:testingId/settle', async (c) => {
    const deps = c.get('deps');
    const { gb, testing } = await testingOf(c);
    const order = await settleDonation(deps, testing);
    await audit(deps, requireElevated(c), 'testing.settle', {
      gbId: gb.id,
      type: 'testing',
      id: testing.id,
      details: { order: order.id },
    });
    return c.body(null, 204);
  });

  app.post('/gbs/:id/testings/:testingId/draw', async (c) => {
    const deps = c.get('deps');
    const { gb, testing } = await testingOf(c);
    const body = await readBody(c, z.object({ blockHash: z.string().max(80) }));
    const draw = await drawDonor(deps, testing, body.blockHash);
    await audit(deps, requireElevated(c), 'testing.draw', {
      gbId: gb.id,
      type: 'testing',
      id: testing.id,
      details: draw,
    });
    return c.json({ draw });
  });

  app.post(
    '/gbs/:id/testings/:testingId/reports',
    bodyLimit({
      maxSize: 21 * 1024 * 1024,
      onError: () => {
        throw ApiError.badRequest('file_too_big', 'El archivo pesa demasiado: el máximo son 20 MB.');
      },
    }),
    async (c) => {
      const deps = c.get('deps');
      const actor = requireElevated(c);
      const { gb, testing } = await testingOf(c);
      const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
      const file = form.file;
      if (!(file instanceof File)) throw ApiError.badRequest('no_file', 'Elige el archivo del informe.');
      const row = await saveReport(deps, actor, gb.id, new Uint8Array(await file.arrayBuffer()));
      await deps.db.insert(testingReports).values({ testingId: testing.id, fileId: row.id });
      await deps.db.update(testings).set({ status: 'reported' }).where(eq(testings.id, testing.id));
      await audit(deps, actor, 'testing.report', { gbId: gb.id, type: 'testing', id: testing.id });
      await notifyParticipants(deps, testing.id);
      return c.json({ fileId: row.id }, 201);
    },
  );

  app.get('/gbs/:id/reports/:fileId', async (c) => {
    const deps = c.get('deps');
    const gb = await managedGb(deps, requireElevated(c), idParam(c.req.param('id')));
    const { row, bytes } = await readFileOfKind(deps, idParam(c.req.param('fileId')), 'report');
    if (row.gbId !== gb.id) throw ApiError.notFound();
    return c.body(new Uint8Array(bytes), 200, {
      'content-type': row.mime,
      'content-disposition': 'attachment',
      'cache-control': 'private, no-store',
    });
  });

  return app;
}
