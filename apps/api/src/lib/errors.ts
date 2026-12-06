import { tr, type Lang, type Vars } from '@veweb/domain';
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
    /** Values for the {placeholders} in `message`. */
    readonly vars?: Vars,
  ) {
    super(tr('es', message, vars));
    this.template = message;
    this.name = 'ApiError';
  }

  /** The Spanish text with its {placeholders}, to show it in another language. */
  readonly template: string;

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

  static conflict(code: string, message: string, vars?: Vars) {
    return new ApiError(409, code, message, undefined, vars);
  }

  static tooMany(seconds: number) {
    const minutes = Math.max(1, Math.ceil(seconds / 60));
    return minutes === 1
      ? new ApiError(429, 'too_many', 'Demasiados intentos seguidos. Espera un minuto y vuelve a probar.')
      : new ApiError(
          429,
          'too_many',
          'Demasiados intentos seguidos. Espera {minutes} minutos y vuelve a probar.',
          undefined,
          { minutes },
        );
  }
}

/** The JSON of an error, in the language of the request. */
export function errorBody(error: ApiError, lang: Lang = 'es') {
  const fields = error.fields
    ? Object.fromEntries(Object.entries(error.fields).map(([key, text]) => [key, tr(lang, text)]))
    : undefined;
  return {
    error: { code: error.code, message: tr(lang, error.template, error.vars), ...(fields ? { fields } : {}) },
  };
}
