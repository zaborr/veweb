import { Hono } from 'hono';
import { z } from 'zod';
import { endSession, requireAccount, startSession } from '../auth/session';
import type { AppEnv } from '../context';
import { limitPerIp } from '../lib/rateLimit';
import { readBody } from '../lib/validate';
import {
  forgotPassword,
  publicAccount,
  registrationMode,
  resendVerification,
  resetPassword,
  signIn,
  signUp,
  usableInvitation,
  verifyEmail,
} from '../services/accounts';

// Spaces pasted around an address are not a mistake worth showing.
const email = z.preprocess(
  (value) => (typeof value === 'string' ? value.trim() : value),
  z.email({ error: 'Escribe un correo válido, como nombre@ejemplo.com.' }).max(254),
);
const password = z.string({ error: 'Escribe una contraseña.' }).min(1, 'Escribe una contraseña.').max(200);
const token = z.string().min(10).max(200);

const signUpBody = z.object({ email, password, invitation: z.string().max(200).optional() });
const signInBody = z.object({
  identifier: z.string().trim().min(1, 'Escribe tu correo.').max(254),
  password,
});

export function authRoutes() {
  const app = new Hono<AppEnv>();

  app.use('/*', async (c, next) => {
    // Sign-in style endpoints: 20 tries a minute per address is plenty for a person.
    if (c.req.method !== 'GET') return limitPerIp(c.get('deps').limiter, 'auth', 20)(c, next);
    await next();
  });

  /** What the sign-up screen needs: the mode, and whether the invitation works. */
  app.get('/registration', async (c) => {
    const deps = c.get('deps');
    const code = c.req.query('invitacion');
    const invitation = await usableInvitation(deps, code);
    return c.json({
      mode: await registrationMode(deps),
      invitation: code ? { valid: invitation !== null, email: invitation?.email ?? null } : null,
    });
  });

  app.post('/signup', async (c) => {
    const body = await readBody(c, signUpBody);
    const account = await signUp(c.get('deps'), body);
    await startSession(c, account);
    return c.json({ account: publicAccount(account) }, 201);
  });

  app.post('/signin', async (c) => {
    const body = await readBody(c, signInBody);
    const account = await signIn(c.get('deps'), body.identifier, body.password);
    await startSession(c, account);
    return c.json({ account: publicAccount(account) });
  });

  app.post('/signout', async (c) => {
    await endSession(c);
    return c.body(null, 204);
  });

  app.get('/me', (c) => {
    const account = c.get('account');
    return c.json({ account: account ? publicAccount(account) : null });
  });

  app.post('/verify-email', async (c) => {
    const body = await readBody(c, z.object({ token }));
    await verifyEmail(c.get('deps'), body.token);
    return c.body(null, 204);
  });

  app.post('/resend-verification', async (c) => {
    await resendVerification(c.get('deps'), requireAccount(c));
    return c.body(null, 204);
  });

  app.post('/forgot-password', async (c) => {
    const body = await readBody(c, z.object({ email }));
    await forgotPassword(c.get('deps'), body.email);
    return c.body(null, 204);
  });

  app.post('/reset-password', async (c) => {
    const body = await readBody(c, z.object({ token, password }));
    await resetPassword(c.get('deps'), body.token, body.password);
    return c.body(null, 204);
  });

  return app;
}
