import { serve } from '@hono/node-server';
import { loadConfig } from '@veweb/config';
import { createDb, createPool } from '@veweb/db';
import { createApp } from './app';
import type { Deps } from './context';
import { dataKey } from './lib/crypto';
import { RateLimiter } from './lib/rateLimit';
import { syncRootAdmin } from './services/root';

const config = loadConfig();
const pool = createPool(config.DATABASE_URL);
const deps: Deps = {
  db: createDb(pool),
  config,
  dataKey: dataKey(config.DATA_ENCRYPTION_KEY),
  limiter: new RateLimiter(),
  now: () => new Date(),
};

const root = await syncRootAdmin(deps);
if (root !== 'none') console.info(`Root administrator ${root}.`);

const server = serve({ fetch: createApp(deps).fetch, port: config.PORT }, (info) => {
  console.info(`veweb API listening on :${info.port}`);
});

const stop = () => {
  server.close(() => {
    void pool.end().then(() => process.exit(0));
  });
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
