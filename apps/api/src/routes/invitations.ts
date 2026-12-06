import { Hono } from 'hono';
import { z } from 'zod';
import { requireElevated, requireSuperadmin } from '../auth/guards';
import type { AppEnv } from '../context';
import { ApiError } from '../lib/errors';
import { idParam, readBody } from '../lib/validate';
import { audit } from '../services/audit';
import {
  createInvitation,
  listInvitations,
  revokeInvitation,
  searchClaimable,
} from '../services/invitations';
import { isAdmin } from '../services/secondStep';

const invitationBody = z.object({
  kind: z.enum(['personal', 'group']),
  email: z.preprocess(
    (v) => (typeof v === 'string' ? v.trim() || null : v),
    z.email({ error: 'Escribe un correo válido.' }).nullable().optional(),
  ),
  maxUses: z
    .number()
    .int()
    .min(2, 'Para una sola persona elige «una persona».')
    .max(500, 'Como mucho 500 personas.')
    .optional(),
  expiresInDays: z.number().int().min(1, 'Mínimo 1 día.').max(90, 'Como mucho 90 días.'),
  note: z.string().trim().max(200).nullable().optional(),
  claimAccountId: z.uuid().nullable().optional(),
});

/**
 * Invitations to open an account (needed when registration is by invitation),
 * and handing over accounts copied from the bot. Admins with the app code.
 */
export function invitationRoutes() {
  const app = new Hono<AppEnv>();

  app.use('/*', async (c, next) => {
    const account = requireElevated(c);
    if (!(await isAdmin(c.get('deps'), account))) {
      throw ApiError.forbidden('not_admin', 'Esta parte es solo para administradores.');
    }
    await next();
  });

  app.get('/', async (c) => {
    return c.json({ invitations: await listInvitations(c.get('deps'), requireElevated(c)) });
  });

  /** The link is in the answer only: it cannot be shown again. */
  app.post('/', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const body = await readBody(c, invitationBody);
    const created = await createInvitation(deps, actor, body);
    await audit(deps, actor, body.claimAccountId ? 'invitation.claim' : 'invitation.create', {
      type: 'invitation',
      id: created.invitation.id,
      ...(body.claimAccountId ? { details: { account: body.claimAccountId } } : {}),
    });
    return c.json({ id: created.invitation.id, link: created.link }, 201);
  });

  app.delete('/:id', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const id = idParam(c.req.param('id'));
    if (!(await revokeInvitation(deps, actor, id))) throw ApiError.notFound('Esta invitación no existe.');
    await audit(deps, actor, 'invitation.revoke', { type: 'invitation', id });
    return c.body(null, 204);
  });

  /** Bot accounts waiting to be claimed, by their old name. Superadmins. */
  app.get('/claimable', async (c) => {
    requireSuperadmin(c);
    return c.json({ accounts: await searchClaimable(c.get('deps'), c.req.query('q') ?? '') });
  });

  return app;
}
