import { accounts, gbAdmins, gbs, platformSettings, testingReports, testings } from '@veweb/db';
import { and, asc, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { requireSuperadmin } from '../auth/guards';
import { endAllSessions } from '../auth/session';
import type { AppEnv } from '../context';
import { ApiError } from '../lib/errors';
import { idParam, readBody } from '../lib/validate';
import { orderBody } from '../lib/order';
import { audit } from '../services/audit';
import {
  listUsers,
  resetLinkFor,
  resetTotp,
  setBlocked,
  signOutEverywhere,
  userDetail,
} from '../services/users';
import { mailUsage, requestServerAction, SERVER_ACTIONS, serverState } from '../services/server';
import {
  accountByEmail,
  addEntry,
  createGb,
  listEntries,
  managedGb,
  removeEntry,
  staffGb,
  type AccessKind,
} from '../services/gbs';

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

/** The platform: GBs and their admins, superadmins, global lists, settings. Superadmins only. */
export function adminRoutes() {
  const app = new Hono<AppEnv>();

  app.use('/*', async (c, next) => {
    requireSuperadmin(c);
    await next();
  });

  app.get('/gbs', async (c) => {
    const rows = await c.get('deps').db.select().from(gbs).orderBy(asc(gbs.name));
    return c.json({ gbs: rows.map(staffGb) });
  });

  app.post('/gbs', async (c) => {
    const deps = c.get('deps');
    const actor = requireSuperadmin(c);
    const body = await readBody(
      c,
      z.object({ name: z.string().trim().min(2, 'Escribe un nombre de al menos 2 letras.').max(80) }),
    );
    const gb = await createGb(deps, actor, body.name);
    await audit(deps, actor, 'gb.create', { gbId: gb.id, details: { name: gb.name } });
    return c.json({ gb: staffGb(gb) }, 201);
  });

  /** The order of the GBs, for everyone: the ids from first to last. */
  app.put('/gbs/order', async (c) => {
    const deps = c.get('deps');
    const actor = requireSuperadmin(c);
    const { ids } = await readBody(c, orderBody);
    await deps.db.transaction(async (tx) => {
      for (const [position, id] of ids.entries()) {
        await tx.update(gbs).set({ position }).where(eq(gbs.id, id));
      }
    });
    await audit(deps, actor, 'gb.reorder', {});
    return c.body(null, 204);
  });

  app.get('/gbs/:id/admins', async (c) => {
    const deps = c.get('deps');
    const gb = await managedGb(deps, requireSuperadmin(c), idParam(c.req.param('id')));
    const rows = await deps.db
      .select({ id: accounts.id, email: accounts.email })
      .from(gbAdmins)
      .innerJoin(accounts, eq(accounts.id, gbAdmins.accountId))
      .where(and(eq(gbAdmins.gbId, gb.id), eq(accounts.isRoot, false)))
      .orderBy(asc(accounts.email));
    return c.json({ admins: rows });
  });

  app.post('/gbs/:id/admins', async (c) => {
    const deps = c.get('deps');
    const actor = requireSuperadmin(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const body = await readBody(c, z.object({ email }));
    const account = await accountByEmail(deps, body.email);
    await deps.db
      .insert(gbAdmins)
      .values({ gbId: gb.id, accountId: account.id, addedBy: actor.isRoot ? null : actor.id })
      .onConflictDoNothing();
    await audit(deps, actor, 'gb.admin.add', { gbId: gb.id, type: 'account', id: account.id });
    return c.json({ admin: { id: account.id, email: account.email } }, 201);
  });

  app.delete('/gbs/:id/admins/:accountId', async (c) => {
    const deps = c.get('deps');
    const actor = requireSuperadmin(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const accountId = idParam(c.req.param('accountId'));
    await deps.db.delete(gbAdmins).where(and(eq(gbAdmins.gbId, gb.id), eq(gbAdmins.accountId, accountId)));
    await audit(deps, actor, 'gb.admin.remove', { gbId: gb.id, type: 'account', id: accountId });
    return c.body(null, 204);
  });

  /** Every lab report on the platform, newest first. */
  app.get('/reports', async (c) => {
    const rows = await c
      .get('deps')
      .db.select({
        fileId: testingReports.fileId,
        createdAt: testingReports.createdAt,
        testing: testings.title,
        lab: testings.labName,
        gbId: gbs.id,
        gbName: gbs.name,
      })
      .from(testingReports)
      .innerJoin(testings, eq(testings.id, testingReports.testingId))
      .innerJoin(gbs, eq(gbs.id, testings.gbId))
      .orderBy(desc(testingReports.createdAt))
      .limit(500);
    return c.json({ reports: rows });
  });

  /** Organisers: may create GBs and run them with their team. */
  app.get('/organizers', async (c) => {
    const rows = await c
      .get('deps')
      .db.select({ id: accounts.id, email: accounts.email })
      .from(accounts)
      .where(eq(accounts.isOrganizer, true))
      .orderBy(asc(accounts.email));
    return c.json({ organizers: rows });
  });

  app.post('/organizers', async (c) => {
    const deps = c.get('deps');
    const actor = requireSuperadmin(c);
    const body = await readBody(c, z.object({ email }));
    const account = await accountByEmail(deps, body.email);
    await deps.db.update(accounts).set({ isOrganizer: true }).where(eq(accounts.id, account.id));
    await audit(deps, actor, 'organizer.add', { type: 'account', id: account.id });
    return c.json({ organizer: { id: account.id, email: account.email } }, 201);
  });

  /** They stop creating GBs; the ones they run stay theirs. */
  app.delete('/organizers/:accountId', async (c) => {
    const deps = c.get('deps');
    const actor = requireSuperadmin(c);
    const accountId = idParam(c.req.param('accountId'));
    await deps.db.update(accounts).set({ isOrganizer: false }).where(eq(accounts.id, accountId));
    await audit(deps, actor, 'organizer.remove', { type: 'account', id: accountId });
    return c.body(null, 204);
  });

  /** Superadmins, without the root administrator: it appears in no list. */
  app.get('/superadmins', async (c) => {
    const rows = await c
      .get('deps')
      .db.select({ id: accounts.id, email: accounts.email })
      .from(accounts)
      .where(and(eq(accounts.isSuperadmin, true), eq(accounts.isRoot, false)))
      .orderBy(asc(accounts.email));
    return c.json({ superadmins: rows });
  });

  app.post('/superadmins', async (c) => {
    const deps = c.get('deps');
    const actor = requireSuperadmin(c);
    const body = await readBody(c, z.object({ email }));
    const account = await accountByEmail(deps, body.email);
    await deps.db.update(accounts).set({ isSuperadmin: true }).where(eq(accounts.id, account.id));
    await audit(deps, actor, 'superadmin.add', { type: 'account', id: account.id });
    return c.json({ superadmin: { id: account.id, email: account.email } }, 201);
  });

  app.delete('/superadmins/:accountId', async (c) => {
    const deps = c.get('deps');
    const actor = requireSuperadmin(c);
    const accountId = idParam(c.req.param('accountId'));
    // The root administrator is changed only in the .env: the API refuses it
    // whatever the page sends, and answers as if it did not exist.
    const [target] = await deps.db.select().from(accounts).where(eq(accounts.id, accountId));
    if (!target || target.isRoot || !target.isSuperadmin) throw ApiError.notFound();
    await deps.db
      .update(accounts)
      .set({ isSuperadmin: false, sessionVersion: target.sessionVersion + 1 })
      .where(and(eq(accounts.id, accountId), eq(accounts.isRoot, false)));
    await endAllSessions(deps, accountId);
    await audit(deps, actor, 'superadmin.remove', { type: 'account', id: accountId });
    return c.body(null, 204);
  });

  app.get('/settings', async (c) => {
    const [row] = await c.get('deps').db.select().from(platformSettings).where(eq(platformSettings.id, 1));
    return c.json({ settings: row });
  });

  app.patch('/settings', async (c) => {
    const deps = c.get('deps');
    const actor = requireSuperadmin(c);
    const body = await readBody(
      c,
      z
        .object({
          registrationMode: z.enum(['open', 'invite']),
          retentionDays: z.number().int().min(7, 'Mínimo 7 días.').max(3650),
          banner: z.string().trim().max(300).nullable(),
        })
        .partial(),
    );
    const [row] = await deps.db
      .update(platformSettings)
      .set({ ...body, updatedAt: deps.now() })
      .where(eq(platformSettings.id, 1))
      .returning();
    await audit(deps, actor, 'settings.update', { details: body });
    return c.json({ settings: row });
  });

  /** Users: search, detail and the actions on an account. */
  app.get('/users', async (c) => {
    const filter = z
      .enum(['all', 'active', 'blocked', 'claimable', 'admins'])
      .catch('all')
      .parse(c.req.query('estado'));
    const page = z.coerce.number().int().min(1).max(10_000).catch(1).parse(c.req.query('pagina'));
    return c.json(await listUsers(c.get('deps'), c.req.query('q') ?? '', filter, page));
  });

  app.get('/users/:id', async (c) => {
    return c.json(await userDetail(c.get('deps'), idParam(c.req.param('id'))));
  });

  app.post('/users/:id/:action', async (c) => {
    const deps = c.get('deps');
    const actor = requireSuperadmin(c);
    const id = idParam(c.req.param('id'));
    const action = z
      .enum(['block', 'unblock', 'reset-link', 'sign-out', 'reset-totp'])
      .safeParse(c.req.param('action'));
    if (!action.success) throw ApiError.notFound('Esta acción no existe.');
    await audit(deps, actor, `user.${action.data}`, { type: 'account', id });
    switch (action.data) {
      case 'block':
      case 'unblock':
        return c.json({ status: await setBlocked(deps, actor, id, action.data === 'block') });
      case 'reset-link':
        return c.json({ link: await resetLinkFor(deps, id) });
      case 'sign-out':
        await signOutEverywhere(deps, id);
        return c.body(null, 204);
      case 'reset-totp':
        await resetTotp(deps, id);
        return c.body(null, 204);
    }
  });

  /** The server and email, for the Servidor page. */
  app.get('/server', async (c) => {
    const deps = c.get('deps');
    return c.json({ server: await serverState(deps.config.HOST_RUNTIME_DIR), mail: await mailUsage(deps) });
  });

  app.post('/server/actions', async (c) => {
    const deps = c.get('deps');
    const actor = requireSuperadmin(c);
    const body = await readBody(c, z.object({ action: z.enum(SERVER_ACTIONS) }));
    const id = await requestServerAction(deps.config.HOST_RUNTIME_DIR, actor, body.action);
    await audit(deps, actor, `server.${body.action}`, { type: 'server', id });
    return c.json({ id }, 202);
  });

  /** Lists for every GB: global VIP and blocked. */
  app.get('/access/:kind', async (c) => {
    const k = listKind(c.req.param('kind'));
    return c.json({ entries: await listEntries(c.get('deps'), null, k) });
  });

  app.post('/access/:kind', async (c) => {
    const deps = c.get('deps');
    const actor = requireSuperadmin(c);
    const k = listKind(c.req.param('kind'));
    const body = await readBody(c, z.object({ email, note: z.string().trim().max(200).optional() }));
    const account = await addEntry(deps, actor, null, k, body.email, body.note);
    await audit(deps, actor, `access.${k}.add`, { type: 'account', id: account.id });
    return c.body(null, 204);
  });

  app.delete('/access/:kind/:entryId', async (c) => {
    const deps = c.get('deps');
    const actor = requireSuperadmin(c);
    if (!(await removeEntry(deps, null, idParam(c.req.param('entryId'))))) throw ApiError.notFound();
    await audit(deps, actor, 'access.remove', { type: 'entry', id: idParam(c.req.param('entryId')) });
    return c.body(null, 204);
  });

  return app;
}
