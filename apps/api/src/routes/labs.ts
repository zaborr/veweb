import { labs } from '@veweb/db';
import { asc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { requireElevated } from '../auth/guards';
import type { AppEnv } from '../context';
import { ApiError } from '../lib/errors';
import { idParam, readBody } from '../lib/validate';
import { audit } from '../services/audit';

const labBody = z.object({
  name: z.string().trim().min(2, 'Escribe el laboratorio.').max(80),
  tests: z
    .array(
      z.object({
        name: z.string().trim().min(1, 'Escribe el nombre del análisis.').max(80),
        costCents: z.number().int().positive('El precio tiene que ser mayor que cero.'),
      }),
    )
    .min(1, 'Añade al menos un análisis con su precio.')
    .max(20),
});

/** Saved labs with their tests and prices, shared by every GB's admins. */
export function labRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/labs', async (c) => {
    requireElevated(c);
    const rows = await c.get('deps').db.select().from(labs).orderBy(asc(labs.name));
    return c.json({ labs: rows.map((l) => ({ id: l.id, name: l.name, tests: l.tests })) });
  });

  app.post('/labs', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const body = await readBody(c, labBody);
    const [lab] = await deps.db
      .insert(labs)
      .values({ ...body, createdBy: actor.isRoot ? null : actor.id })
      .returning();
    await audit(deps, actor, 'lab.create', { type: 'lab', id: lab?.id });
    return c.json({ lab }, 201);
  });

  app.put('/labs/:id', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const body = await readBody(c, labBody);
    const [lab] = await deps.db
      .update(labs)
      .set(body)
      .where(eq(labs.id, idParam(c.req.param('id'))))
      .returning();
    if (!lab) throw ApiError.notFound('Este laboratorio no existe.');
    await audit(deps, actor, 'lab.update', { type: 'lab', id: lab.id });
    return c.json({ lab });
  });

  app.delete('/labs/:id', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const id = idParam(c.req.param('id'));
    await deps.db.delete(labs).where(eq(labs.id, id));
    await audit(deps, actor, 'lab.delete', { type: 'lab', id });
    return c.body(null, 204);
  });

  return app;
}
