import { gbAdmins, gbs, orders } from '@veweb/db';
import { and, count, eq, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { requireCreator, requireElevated } from '../auth/guards';
import { duplicateGb } from '../services/catalogTools';
import type { AppEnv } from '../context';
import { ApiError } from '../lib/errors';
import { idParam, readBody } from '../lib/validate';
import { audit } from '../services/audit';
import {
  accountByEmail,
  closePreview,
  createGb,
  teamGb,
  teamOf,
  addEntry,
  listEntries,
  managedGb,
  managedGbs,
  removeEntry,
  staffGb,
  type AccessKind,
} from '../services/gbs';

/** An optional English text: blank becomes null, left out stays as it was. */
const english = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v === undefined ? undefined : v || null));

const settingsBody = z
  .object({
    name: z.string().trim().min(2, 'Escribe un nombre de al menos 2 letras.').max(80),
    description: z.string().trim().max(2000),
    nameEn: english(80),
    descriptionEn: english(2000),
    currency: z.enum(['USD', 'EUR'], { error: 'Moneda no admitida.' }),
    visibility: z.enum(['visible', 'hidden', 'vip']),
    privateMode: z.boolean(),
    closesAt: z.iso.datetime({ offset: true, error: 'Fecha no válida.' }).nullable(),
    minUnits: z.number().int().positive('El mínimo tiene que ser mayor que cero.').nullable(),
    terms: z.string().trim().max(20_000),
    termsEn: english(20_000),
    orderFeeCents: z.number().int().min(0).max(100_000),
    checkoutFields: z
      .array(z.object({ label: z.string().trim().min(1).max(80), required: z.boolean() }))
      .max(5, 'Como mucho 5 preguntas.'),
    autoCancelHours: z
      .number()
      .int()
      .min(1, 'Mínimo 1 hora.')
      .max(24 * 60),
  })
  .partial();

/** Which status changes are allowed, and what each is called. */
const TRANSITIONS: Record<string, { from: string[]; to: 'open' | 'closed' | 'finished' }> = {
  open: { from: ['draft', 'closed'], to: 'open' },
  close: { from: ['open'], to: 'closed' },
  finish: { from: ['closed'], to: 'finished' },
};

const email = z.preprocess(
  (v) => (typeof v === 'string' ? v.trim() : v),
  z.email({ error: 'Escribe un correo válido.' }),
);
const kinds = ['vip', 'member', 'blocked'] as const;
/** The list named in the address, or a 404. */
const listKind = (value: string): AccessKind => {
  const found = kinds.find((k) => k === value);
  if (!found) throw ApiError.notFound('Lista desconocida.');
  return found;
};

/** Running a GB: its admins, and superadmins. Needs the app code. */
export function staffRoutes() {
  const app = new Hono<AppEnv>();

  app.use('/*', async (c, next) => {
    requireElevated(c);
    await next();
  });

  app.get('/gbs', async (c) => {
    const list = await managedGbs(c.get('deps'), requireElevated(c));
    return c.json({ gbs: list.map(staffGb) });
  });

  /** A new GB, by a superadmin or an organiser. */
  app.post('/gbs', async (c) => {
    const deps = c.get('deps');
    const actor = requireCreator(c);
    const body = await readBody(
      c,
      z.object({ name: z.string().trim().min(2, 'Escribe un nombre de al menos 2 letras.').max(80) }),
    );
    const gb = await createGb(deps, actor, body.name);
    await audit(deps, actor, 'gb.create', { gbId: gb.id, details: { name: gb.name } });
    return c.json({ gb: staffGb(gb) }, 201);
  });

  /** What closing the GB leaves behind: unpaid orders, carts, units against the minimum. */
  app.get('/gbs/:id/close-preview', async (c) => {
    const deps = c.get('deps');
    const gb = await managedGb(deps, requireElevated(c), idParam(c.req.param('id')));
    return c.json(await closePreview(deps, gb));
  });

  /**
   * Deletes a GB for good, with its catalogue, settings and testings. Only
   * one where no order went ahead: otherwise it is finished, not deleted.
   */
  app.delete('/gbs/:id', async (c) => {
    const deps = c.get('deps');
    const actor = requireCreator(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const body = await readBody(c, z.object({ confirm: z.string() }));
    if (body.confirm.trim() !== gb.name) {
      throw ApiError.badRequest('confirm', 'Escribe el nombre del GB tal cual para borrarlo.');
    }
    const [live] = await deps.db
      .select({ n: count() })
      .from(orders)
      .where(and(eq(orders.gbId, gb.id), ne(orders.status, 'cancelled')));
    if ((live?.n ?? 0) > 0) {
      throw ApiError.conflict(
        'has_orders',
        'Este GB tiene pedidos: márcalo como terminado en vez de borrarlo.',
      );
    }
    await deps.db.transaction(async (tx) => {
      await tx.delete(orders).where(eq(orders.gbId, gb.id));
      await tx.delete(gbs).where(eq(gbs.id, gb.id));
    });
    await audit(deps, actor, 'gb.delete', { details: { name: gb.name, slug: gb.slug } });
    return c.body(null, 204);
  });

  /** A copy of the GB (settings, catalogue, team, lists), as a draft. */
  app.post('/gbs/:id/duplicate', async (c) => {
    const deps = c.get('deps');
    const actor = requireCreator(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const body = await readBody(
      c,
      z.object({ name: z.string().trim().min(2, 'Escribe un nombre de al menos 2 letras.').max(80) }),
    );
    const copy = await duplicateGb(deps, actor, gb, body.name);
    await audit(deps, actor, 'gb.duplicate', { gbId: copy.id, details: { from: gb.id } });
    return c.json({ gb: staffGb(copy) }, 201);
  });

  /** The GB's team: anyone running it sees it; superadmins and organisers change it. */
  app.get('/gbs/:id/team', async (c) => {
    const deps = c.get('deps');
    const gb = await managedGb(deps, requireElevated(c), idParam(c.req.param('id')));
    return c.json({ admins: await teamOf(deps, gb.id) });
  });

  app.post('/gbs/:id/team', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await teamGb(deps, actor, idParam(c.req.param('id')));
    const body = await readBody(c, z.object({ email }));
    const account = await accountByEmail(deps, body.email);
    await deps.db
      .insert(gbAdmins)
      .values({ gbId: gb.id, accountId: account.id, addedBy: actor.isRoot ? null : actor.id })
      .onConflictDoNothing();
    await audit(deps, actor, 'gb.admin.add', { gbId: gb.id, type: 'account', id: account.id });
    return c.json({ admin: { id: account.id, email: account.email } }, 201);
  });

  app.delete('/gbs/:id/team/:accountId', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await teamGb(deps, actor, idParam(c.req.param('id')));
    const accountId = idParam(c.req.param('accountId'));
    if (accountId === actor.id && !actor.isSuperadmin) {
      throw ApiError.conflict('self', 'No puedes quitarte a ti mismo del equipo.');
    }
    await deps.db.delete(gbAdmins).where(and(eq(gbAdmins.gbId, gb.id), eq(gbAdmins.accountId, accountId)));
    await audit(deps, actor, 'gb.admin.remove', { gbId: gb.id, type: 'account', id: accountId });
    return c.body(null, 204);
  });

  app.get('/gbs/:id', async (c) => {
    const gb = await managedGb(c.get('deps'), requireElevated(c), idParam(c.req.param('id')));
    return c.json({ gb: staffGb(gb) });
  });

  app.patch('/gbs/:id', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const body = await readBody(c, settingsBody);
    const termsChanged =
      (body.terms !== undefined && body.terms !== gb.terms) ||
      (body.termsEn !== undefined && body.termsEn !== gb.termsEn);
    const [updated] = await deps.db
      .update(gbs)
      .set({
        ...body,
        closesAt:
          body.closesAt === undefined ? undefined : body.closesAt === null ? null : new Date(body.closesAt),
        // Changed conditions are accepted again before the next order.
        termsVersion: termsChanged ? gb.termsVersion + 1 : undefined,
        updatedAt: deps.now(),
      })
      .where(eq(gbs.id, gb.id))
      .returning();
    await audit(deps, actor, 'gb.update', { gbId: gb.id, details: { fields: Object.keys(body) } });
    return c.json({ gb: staffGb(updated ?? gb) });
  });

  app.post('/gbs/:id/status', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const body = await readBody(c, z.object({ action: z.enum(['open', 'close', 'finish']) }));
    const rule = TRANSITIONS[body.action];
    if (!rule || !rule.from.includes(gb.status)) {
      throw ApiError.conflict('bad_status', 'Este GB no puede pasar a ese estado ahora.');
    }
    const [updated] = await deps.db
      .update(gbs)
      .set({
        status: rule.to,
        // Reopened after its closing date: the old date would close it again at once.
        ...(rule.to === 'open' && gb.closesAt && gb.closesAt <= deps.now() ? { closesAt: null } : {}),
        updatedAt: deps.now(),
      })
      .where(eq(gbs.id, gb.id))
      .returning();
    await audit(deps, actor, `gb.${body.action}`, { gbId: gb.id });
    return c.json({ gb: staffGb(updated ?? gb) });
  });

  app.get('/gbs/:id/access/:kind', async (c) => {
    const deps = c.get('deps');
    const gb = await managedGb(deps, requireElevated(c), idParam(c.req.param('id')));
    const k = listKind(c.req.param('kind'));
    return c.json({ entries: await listEntries(deps, gb.id, k) });
  });

  app.post('/gbs/:id/access/:kind', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const k = listKind(c.req.param('kind'));
    const body = await readBody(c, z.object({ email, note: z.string().trim().max(200).optional() }));
    const account = await addEntry(deps, actor, gb.id, k, body.email, body.note);
    await audit(deps, actor, `access.${k}.add`, { gbId: gb.id, type: 'account', id: account.id });
    return c.body(null, 204);
  });

  app.delete('/gbs/:id/access/:kind/:entryId', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    if (!(await removeEntry(deps, gb.id, idParam(c.req.param('entryId'))))) throw ApiError.notFound();
    await audit(deps, actor, 'access.remove', {
      gbId: gb.id,
      type: 'entry',
      id: idParam(c.req.param('entryId')),
    });
    return c.body(null, 204);
  });

  return app;
}
