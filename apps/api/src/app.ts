import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { secureHeaders } from 'hono/secure-headers';
import { loadSession } from './auth/session';
import type { AppEnv, Deps } from './context';
import { ApiError, errorBody } from './lib/errors';
import { requestLang } from './lib/lang';
import { tr } from '@veweb/domain';
import { adminRoutes } from './routes/admin';
import { authRoutes } from './routes/auth';
import { fileRoutes, staffCatalogRoutes } from './routes/catalog';
import { gbRoutes } from './routes/gbs';
import { inboxRoutes, staffBroadcastRoutes } from './routes/inbox';
import { invitationRoutes } from './routes/invitations';
import { customerOrderRoutes, staffSetupRoutes } from './routes/orders';
import { customerPaymentRoutes, staffOrderRoutes } from './routes/payments';
import { customerTestingRoutes, staffTestingRoutes } from './routes/testings';
import { labRoutes } from './routes/labs';
import { staffRoutes } from './routes/staff';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** The largest body of a request that is not a file upload. */
export const JSON_LIMIT_BYTES = 256 * 1024;

/** Builds the API. Kept apart from the server so tests can call it directly. */
export function createApp(deps: Deps) {
  const app = new Hono<AppEnv>();

  // JSON only: nothing to render, nothing to frame.
  app.use(
    '*',
    secureHeaders({
      contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      strictTransportSecurity:
        deps.config.NODE_ENV === 'production' ? 'max-age=31536000; includeSubDomains' : false,
    }),
  );

  // The site's own addresses: its domain and, with Tor, its onion address.
  const ownOrigins = new Set(
    [deps.config.PUBLIC_URL, deps.config.ONION_URL]
      .filter((u): u is string => Boolean(u))
      .map((u) => new URL(u).origin),
  );

  app.use('*', async (c, next) => {
    c.set('deps', deps);
    // CSRF: a write must carry the header our site adds, which a form or an
    // image on another site cannot send, and come from our own origin.
    if (!SAFE_METHODS.has(c.req.method)) {
      const origin = c.req.header('origin');
      if (c.req.header('x-veweb') !== '1' || (origin && !ownOrigins.has(origin))) {
        throw ApiError.forbidden(
          'csrf',
          'La petición no viene de la web. Recarga la página y vuelve a probar.',
        );
      }
    }
    await next();
  });

  // Ordinary requests are small: a huge body is refused before it is read.
  // File uploads (multipart) have their own, larger limit on their routes.
  const jsonLimit = bodyLimit({
    maxSize: JSON_LIMIT_BYTES,
    onError: () => {
      throw new ApiError(413, 'too_big', 'La petición es demasiado grande.');
    },
  });
  app.use('*', async (c, next) => {
    if (SAFE_METHODS.has(c.req.method) || c.req.header('content-type')?.startsWith('multipart/form-data')) {
      return next();
    }
    return jsonLimit(c, next);
  });

  app.use('*', loadSession);

  app.get('/health', (c) => c.json({ ok: true }));
  app.route('/auth', authRoutes());
  app.route('/admin', adminRoutes());
  app.route('/invitations', invitationRoutes());
  app.route('/staff', staffRoutes());
  app.route('/staff', staffCatalogRoutes());
  app.route('/staff', staffSetupRoutes());
  app.route('/staff', staffOrderRoutes());
  app.route('/staff', staffTestingRoutes());
  app.route('/staff', labRoutes());
  app.route('/staff', staffBroadcastRoutes());
  app.route('/files', fileRoutes());
  app.route('/gbs', gbRoutes());
  app.route('/', customerOrderRoutes());
  app.route('/', customerPaymentRoutes());
  app.route('/', customerTestingRoutes());
  app.route('/', inboxRoutes());

  app.notFound((c) =>
    c.json({ error: { code: 'not_found', message: tr(requestLang(c), 'No existe.') } }, 404),
  );

  app.onError((error, c) => {
    if (error instanceof ApiError) return c.json(errorBody(error, requestLang(c)), error.status);
    console.error(error);
    return c.json(
      {
        error: {
          code: 'server_error',
          message: tr(requestLang(c), 'Algo ha fallado en el servidor. Vuelve a intentarlo en un momento.'),
        },
      },
      500,
    );
  });

  return app;
}

export type App = ReturnType<typeof createApp>;
