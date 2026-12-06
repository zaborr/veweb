import { loadConfig } from '@veweb/config';
import type { Database } from '@veweb/db';
import { describe, expect, it } from 'vitest';
import { createApp, JSON_LIMIT_BYTES } from './app';
import { dataKey } from './lib/crypto';
import { RateLimiter } from './lib/rateLimit';

// No database: these requests never reach it.
const ONION = 'http://abcdefghijklmnopqrstuvwxyz234567abcdefghijklmnopqrstuv.onion';
const app = createApp({
  db: {} as Database,
  config: loadConfig({ PUBLIC_URL: 'http://veweb.test', ONION_URL: ONION }),
  dataKey: dataKey(undefined),
  limiter: new RateLimiter(),
  now: () => new Date(),
});

describe('API', () => {
  it('answers the health check', async () => {
    const res = await app.request('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('answers 404 with a JSON error', async () => {
    const res = await app.request('/nope');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: 'not_found', message: 'No existe.' } });
  });

  it('refuses writes without the site header (CSRF)', async () => {
    const res = await app.request('/auth/signin', { method: 'POST', body: '{}' });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('csrf');
  });

  it('refuses writes from another origin', async () => {
    const res = await app.request('/auth/signin', {
      method: 'POST',
      headers: { 'x-veweb': '1', origin: 'https://evil.example' },
      body: '{}',
    });
    expect(res.status).toBe(403);
  });

  it('accepts writes from its onion address', async () => {
    const res = await app.request('/auth/signin', {
      method: 'POST',
      headers: { 'x-veweb': '1', origin: ONION, 'content-type': 'application/json' },
      body: '{}',
    });
    // Past the CSRF check: refused only for the empty form.
    expect(res.status).toBe(400);
  });

  it('refuses a request body that is too big before reading it', async () => {
    const res = await app.request('/auth/signin', {
      method: 'POST',
      headers: { 'x-veweb': '1', 'content-type': 'application/json' },
      body: JSON.stringify({ identifier: 'x'.repeat(JSON_LIMIT_BYTES), password: 'x' }),
    });
    expect(res.status).toBe(413);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('too_big');
  });

  it('sends security headers', async () => {
    const res = await app.request('/health');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
  });
});
