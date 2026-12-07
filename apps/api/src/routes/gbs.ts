import { Hono } from 'hono';
import { requireAccount } from '../auth/session';
import type { AppEnv } from '../context';
import { requestLang } from '../lib/lang';
import { catalogOf } from '../services/catalog';
import { gbForAccount, gbsFor, publicGb, unitsOrdered } from '../services/gbs';

/** What customers see: the GBs open to them. */
export function gbRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/', async (c) => {
    const rows = await gbsFor(c.get('deps'), requireAccount(c));
    const shown = rows.flatMap(({ gb, access }) => {
      if (access === 'none' || (access === 'admin' && gb.status === 'draft')) return [];
      return [publicGb(gb, access, requestLang(c))];
    });
    return c.json({ gbs: shown });
  });

  app.get('/:slug', async (c) => {
    const deps = c.get('deps');
    const { gb, access } = await gbForAccount(deps, requireAccount(c), c.req.param('slug'));
    // With a minimum, everyone sees how far the GB has got.
    const units = gb.minUnits ? await unitsOrdered(deps, gb.id) : null;
    return c.json({ gb: { ...publicGb(gb, access, requestLang(c)), units } });
  });

  app.get('/:slug/catalog', async (c) => {
    const deps = c.get('deps');
    const { gb } = await gbForAccount(deps, requireAccount(c), c.req.param('slug'));
    return c.json(await catalogOf(deps, gb.id, true, requestLang(c)));
  });

  return app;
}
