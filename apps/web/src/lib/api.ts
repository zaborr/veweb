/** An error the API answered, with a message ready to show to the person. */
import { lang, t } from '../i18n';
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const FALLBACK = t('Algo ha fallado. Vuelve a intentarlo en un momento.');
const OFFLINE = t('No hay conexión. Revisa internet y vuelve a intentarlo.');

interface ErrorBody {
  error?: { code?: string; message?: string; fields?: Record<string, string> };
}

/**
 * Calls the API under /api with the session cookie. Writes carry a header the
 * API demands, which a form on another site cannot add (CSRF protection).
 */
export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const method = init.method ?? (init.body === undefined ? 'GET' : 'POST');
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: {
        accept: 'application/json',
        'x-lang': lang(),
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(method === 'GET' ? {} : { 'x-veweb': '1' }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new ApiError(0, 'offline', OFFLINE);
  }
  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const error = (data as ErrorBody | null)?.error;
    throw new ApiError(res.status, error?.code ?? 'error', error?.message ?? FALLBACK, error?.fields ?? {});
  }
  return data as T;
}

/** The message to show for anything thrown by a call. */
export function errorMessage(error: unknown): string {
  return error instanceof ApiError ? error.message : FALLBACK;
}

/** Uploads one file as multipart form data (field `file`). */
export async function apiUpload<T>(path: string, file: File): Promise<T> {
  const form = new FormData();
  form.append('file', file);
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { accept: 'application/json', 'x-lang': lang(), 'x-veweb': '1' },
      body: form,
    });
  } catch {
    throw new ApiError(0, 'offline', OFFLINE);
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const error = (data as ErrorBody | null)?.error;
    throw new ApiError(res.status, error?.code ?? 'error', error?.message ?? FALLBACK, error?.fields ?? {});
  }
  return data as T;
}
