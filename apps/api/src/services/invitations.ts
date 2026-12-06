import { accounts, invitations, orders } from '@veweb/db';
import { and, count, desc, eq, ilike, isNull, sql } from 'drizzle-orm';
import type { Account, Deps } from '../context';
import { hashToken, randomToken } from '../lib/crypto';
import { ApiError } from '../lib/errors';
import { normalizeEmail } from './accounts';

const DAY = 24 * 60 * 60 * 1000;

export interface InvitationInput {
  kind: 'personal' | 'group';
  /** Personal only: the account can only be opened with this email. */
  email?: string | null | undefined;
  /** Group only: how many people can use it. */
  maxUses?: number | undefined;
  expiresInDays: number;
  note?: string | null | undefined;
  /** Hands over an account copied from the bot (superadmins only). */
  claimAccountId?: string | null | undefined;
}

/** The link to share. Only its hash is stored: it is shown once. */
export function invitationLink(deps: Deps, code: string): string {
  return `${deps.config.PUBLIC_URL}/alta?invitacion=${encodeURIComponent(code)}`;
}

export async function createInvitation(deps: Deps, actor: Account, input: InvitationInput) {
  if (input.claimAccountId) {
    if (!actor.isSuperadmin) {
      throw ApiError.forbidden('not_superadmin', 'Solo los superadmins pueden entregar cuentas del bot.');
    }
    const [target] = await deps.db
      .select({ status: accounts.status })
      .from(accounts)
      .where(eq(accounts.id, input.claimAccountId));
    if (target?.status !== 'claimable') {
      throw ApiError.badRequest('not_claimable', 'Esa cuenta ya no está esperando a que la reclamen.');
    }
  }
  const personal = input.kind === 'personal' || Boolean(input.claimAccountId);
  const code = randomToken(18);
  const [row] = await deps.db
    .insert(invitations)
    .values({
      codeHash: hashToken(code),
      kind: personal ? 'personal' : 'group',
      email: personal && input.email ? normalizeEmail(input.email) : null,
      maxUses: personal ? 1 : (input.maxUses ?? 10),
      expiresAt: new Date(deps.now().getTime() + input.expiresInDays * DAY),
      claimAccountId: input.claimAccountId ?? null,
      note: input.note?.trim() || null,
      createdBy: actor.isRoot ? null : actor.id,
    })
    .returning();
  if (!row) throw new Error('Invitation not created');
  return { invitation: row, code, link: invitationLink(deps, code) };
}

/** Superadmins see every invitation; GB admins the ones they made. */
export async function listInvitations(deps: Deps, actor: Account) {
  const rows = await deps.db
    .select({
      id: invitations.id,
      kind: invitations.kind,
      email: invitations.email,
      maxUses: invitations.maxUses,
      uses: invitations.uses,
      expiresAt: invitations.expiresAt,
      revokedAt: invitations.revokedAt,
      note: invitations.note,
      claimUsername: accounts.legacyUsername,
      createdAt: invitations.createdAt,
    })
    .from(invitations)
    .leftJoin(accounts, eq(accounts.id, invitations.claimAccountId))
    .where(actor.isSuperadmin ? undefined : eq(invitations.createdBy, actor.id))
    .orderBy(desc(invitations.createdAt))
    .limit(100);
  const now = deps.now();
  return rows.map((r) => ({
    ...r,
    state:
      r.revokedAt !== null
        ? ('revoked' as const)
        : r.uses >= r.maxUses
          ? ('used' as const)
          : r.expiresAt !== null && r.expiresAt <= now
            ? ('expired' as const)
            : ('active' as const),
  }));
}

export async function revokeInvitation(deps: Deps, actor: Account, id: string): Promise<boolean> {
  const rows = await deps.db
    .update(invitations)
    .set({ revokedAt: deps.now() })
    .where(
      and(
        eq(invitations.id, id),
        isNull(invitations.revokedAt),
        actor.isSuperadmin ? undefined : eq(invitations.createdBy, actor.id),
      ),
    )
    .returning({ id: invitations.id });
  return rows.length > 0;
}

/** Accounts copied from the bot and not claimed yet, by their old name. */
export async function searchClaimable(deps: Deps, query: string) {
  const q = query
    .trim()
    .toLowerCase()
    .replace(/[%_\\]/g, '');
  if (q.length < 2) return [];
  return deps.db
    .select({
      id: accounts.id,
      legacyUsername: accounts.legacyUsername,
      hasPassword: sql<boolean>`${accounts.passwordHash} is not null`,
      orders: count(orders.id),
      createdAt: accounts.createdAt,
    })
    .from(accounts)
    .leftJoin(orders, eq(orders.accountId, accounts.id))
    .where(and(eq(accounts.status, 'claimable'), ilike(accounts.legacyUsername, `%${q}%`)))
    .groupBy(accounts.id)
    .orderBy(accounts.legacyUsername)
    .limit(20);
}
