import { Hono } from 'hono';

/** Builds the API. Kept apart from the server so tests can call it directly. */
export function createApp() {
  const app = new Hono();

  app.get('/health', (c) => c.json({ ok: true }));

  app.notFound((c) => c.json({ error: { code: 'not_found', message: 'No existe.' } }, 404));

  return app;
}

export type App = ReturnType<typeof createApp>;
