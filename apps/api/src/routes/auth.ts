import { Hono } from 'hono';
import { requestLang } from '../lib/lang';
import { z } from 'zod';
import { elevateSession, endSession, requireAccount, startSession } from '../auth/session';
import { changePassword, signOutEverywhere } from '../services/users';
import {
  checkSecondStep,
  confirmTotpSetup,
  isAdmin,
  secondStepFor,
  startTotpSetup,
} from '../services/secondStep';
import type { AppEnv } from '../context';
import { limitPerIp } from '../lib/rateLimit';
import { readBody } from '../lib/validate';
import {
  claimWithEmail,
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
    const account = await signUp(c.get('deps'), { ...body, language: requestLang(c) });
    await startSession(c, account);
    return c.json({ account: publicAccount(account) }, 201);
  });

  app.post('/signin', async (c) => {
    const body = await readBody(c, signInBody);
    const deps = c.get('deps');
    const account = await signIn(deps, body.identifier, body.password);
    await startSession(c, account);
    // Admins are signed in, but admin pages wait for the app code.
    return c.json({ account: publicAccount(account), secondStep: await secondStepFor(deps, account) });
  });

  /** The code of the authenticator app (or a recovery code) after the password. */
  app.post('/second-step', async (c) => {
    const deps = c.get('deps');
    const account = requireAccount(c);
    const body = await readBody(
      c,
      z.object({ code: z.string().trim().min(1, 'Escribe el código.').max(20) }),
    );
    await checkSecondStep(deps, account, body.code);
    await elevateSession(c, account);
    return c.json({ account: publicAccount(account), elevated: true });
  });

  /** Starts linking an authenticator app: the secret and the link for the QR code. */
  app.post('/totp/setup', async (c) => {
    return c.json(await startTotpSetup(c.get('deps'), requireAccount(c)));
  });

  /** Confirms the app with its first code; answers the recovery codes, shown once. */
  app.post('/totp/confirm', async (c) => {
    const deps = c.get('deps');
    const account = requireAccount(c);
    const body = await readBody(
      c,
      z.object({ code: z.string().trim().min(1, 'Escribe el código.').max(20) }),
    );
    const recoveryCodes = await confirmTotpSetup(deps, account, body.code);
    await elevateSession(c, account);
    return c.json({ recoveryCodes });
  });

  /** Changes the password; other browsers are signed out, this one stays. */
  app.post('/password', async (c) => {
    const deps = c.get('deps');
    const body = await readBody(
      c,
      z.object({
        current: z.string().min(1, 'Escribe tu contraseña actual.').max(200),
        password: z.string().max(200),
      }),
    );
    const account = await changePassword(deps, requireAccount(c), body.current, body.password);
    await startSession(c, account, c.get('elevated'));
    return c.body(null, 204);
  });

  /** Signs out every browser, this one included. */
  app.post('/signout-all', async (c) => {
    const deps = c.get('deps');
    await signOutEverywhere(deps, requireAccount(c).id);
    await endSession(c);
    return c.body(null, 204);
  });

  app.post('/signout', async (c) => {
    await endSession(c);
    return c.body(null, 204);
  });

  app.get('/me', async (c) => {
    const account = c.get('account');
    if (!account) return c.json({ account: null });
    return c.json({
      account: publicAccount(account),
      isAdmin: await isAdmin(c.get('deps'), account),
      elevated: c.get('elevated'),
      secondStep: c.get('elevated') ? 'none' : await secondStepFor(c.get('deps'), account),
    });
  });

  /** A bot account signed in with its old username gives its email. */
  app.post('/claim', async (c) => {
    const deps = c.get('deps');
    const body = await readBody(c, z.object({ email }));
    const account = await claimWithEmail(deps, requireAccount(c), body.email);
    return c.json({ account: publicAccount(account) });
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
