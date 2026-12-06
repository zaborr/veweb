import type { Context } from 'hono';
import type { z } from 'zod';
import { ApiError } from './errors';

/**
 * Reads and checks a JSON body. On a problem the answer names each field with
 * its message, so the form can show it next to the input.
 */
export async function readBody<S extends z.ZodType>(c: Context, schema: S): Promise<z.infer<S>> {
  const raw: unknown = await c.req.json().catch(() => {
    throw ApiError.badRequest('bad_json', 'No se ha podido leer lo enviado.');
  });
  const result = schema.safeParse(raw);
  if (!result.success) {
    const fields: Record<string, string> = {};
    for (const issue of result.error.issues) {
      const key = issue.path.join('.') || '_';
      fields[key] ??= issue.message;
    }
    const first = Object.values(fields)[0] ?? 'Revisa los datos.';
    throw ApiError.badRequest('invalid', first, fields);
  }
  return result.data;
}
