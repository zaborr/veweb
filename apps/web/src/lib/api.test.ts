import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, errorMessage } from './api';

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubFetch(response: Response | Error) {
  const fetchMock = vi.fn(() =>
    response instanceof Error ? Promise.reject(response) : Promise.resolve(response),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('api', () => {
  it('reads JSON and sends no CSRF header on reads', async () => {
    const fetchMock = stubFetch(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await expect(api('/health')).resolves.toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/health');
    expect(init.method).toBe('GET');
    expect(init.headers).not.toHaveProperty('x-veweb');
  });

  it('marks writes for the CSRF check', async () => {
    const fetchMock = stubFetch(new Response(null, { status: 204 }));
    await api('/session', { method: 'DELETE' });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.headers).toHaveProperty('x-veweb', '1');
  });

  it('turns API errors into a message to show', async () => {
    stubFetch(
      new Response(
        JSON.stringify({ error: { code: 'bad_password', message: 'La contraseña no es correcta.' } }),
        {
          status: 400,
        },
      ),
    );
    const error = await api('/session', { body: {} }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(errorMessage(error)).toBe('La contraseña no es correcta.');
  });

  it('explains a lost connection', async () => {
    stubFetch(new TypeError('Failed to fetch'));
    const error = await api('/health').catch((e: unknown) => e);
    expect(errorMessage(error)).toBe('No hay conexión. Revisa internet y vuelve a intentarlo.');
  });
});
