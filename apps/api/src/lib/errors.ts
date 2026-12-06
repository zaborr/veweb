import type { ContentfulStatusCode } from 'hono/utils/http-status';

/**
 * An error the person can read. `message` is shown as it is, in Spanish and
 * in plain words; `code` is for the code that reacts to it.
 */
export class ApiError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  static badRequest(code: string, message: string, fields?: Record<string, string>) {
    return new ApiError(400, code, message, fields);
  }

  static unauthorized(message = 'Tienes que entrar con tu cuenta.') {
    return new ApiError(401, 'unauthorized', message);
  }

  static forbidden(code: string, message: string) {
    return new ApiError(403, code, message);
  }

  static notFound(message = 'No existe.') {
    return new ApiError(404, 'not_found', message);
  }

  static conflict(code: string, message: string) {
    return new ApiError(409, code, message);
  }

  static tooMany(seconds: number) {
    const minutes = Math.max(1, Math.ceil(seconds / 60));
    return new ApiError(
      429,
      'too_many',
      `Demasiados intentos seguidos. Espera ${minutes === 1 ? 'un minuto' : `${minutes} minutos`} y vuelve a probar.`,
    );
  }
}

export function errorBody(error: ApiError) {
  return {
    error: { code: error.code, message: error.message, ...(error.fields ? { fields: error.fields } : {}) },
  };
}
