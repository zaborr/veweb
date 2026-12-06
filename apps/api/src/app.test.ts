import { describe, expect, it } from 'vitest';
import { createApp } from './app';

describe('API', () => {
  it('answers the health check', async () => {
    const res = await createApp().request('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('answers 404 with a JSON error', async () => {
    const res = await createApp().request('/nope');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: 'not_found', message: 'No existe.' } });
  });
});
