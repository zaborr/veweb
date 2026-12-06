import { Hono } from 'hono';
import { requireAccount } from '../auth/session';
import type { AppEnv } from '../context';
import { gbForAccount, gbsFor, publicGb } from '../services/gbs';

/** What customers see: the GBs open to them. */
export function gbRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/', async (c) => {
    const rows = await gbsFor(c.get('deps'), requireAccount(c));
    return c.json({
      gbs: rows.filter((r) => r.access === 'view' || r.gb.status !== 'draft').map((r) => publicGb(r.gb, r.access)),
    });
  });

  app.get('/:slug', async (c) => {
    const { gb, access } = await gbForAccount(c.get('deps'), requireAccount(c), c.req.param('slug'));
    if (access === 'none') throw new Error('unreachable');
    return c.json({ gb: publicGb(gb, access) });
  });

  return app;
}
