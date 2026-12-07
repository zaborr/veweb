import { accessEntries, accounts, cartItems, gbAdmins, gbs, orderItems, orders } from '@veweb/db';
import { gbAccess, localized, slugify, type Lang } from '@veweb/domain';
import { and, asc, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import type { Account, Deps } from '../context';
import { ApiError } from '../lib/errors';
import { normalizeEmail } from './accounts';

export type Gb = typeof gbs.$inferSelect;
export type AccessKind = 'vip' | 'member' | 'blocked';

/** The lists an account is on: for every GB (null) or for some GBs. */
async function entriesOf(deps: Deps, accountId: string) {
  return deps.db
    .select({ kind: accessEntries.kind, gbId: accessEntries.gbId })
    .from(accessEntries)
    .where(eq(accessEntries.accountId, accountId));
}

async function adminGbIds(deps: Deps, accountId: string): Promise<Set<string>> {
  const rows = await deps.db
    .select({ gbId: gbAdmins.gbId })
    .from(gbAdmins)
    .where(eq(gbAdmins.accountId, accountId));
  return new Set(rows.map((r) => r.gbId));
}

function accessFor(
  gb: Gb,
  account: Account,
  adminOf: Set<string>,
  entries: { kind: AccessKind; gbId: string | null }[],
) {
  const on = (kind: AccessKind, onlyThisGb = false) =>
    entries.some((e) => e.kind === kind && (e.gbId === gb.id || (!onlyThisGb && e.gbId === null)));
  return gbAccess({
    status: gb.status,
    visibility: gb.visibility,
    privateMode: gb.privateMode,
    isGbAdmin: adminOf.has(gb.id),
    isSuperadmin: account.isSuperadmin,
    blocked: on('blocked'),
    vip: on('vip'),
    member: on('member', true),
  });
}

/** Whether the account administers at least one GB (then it signs in with the app code). */
export async function administersAnyGb(deps: Deps, accountId: string): Promise<boolean> {
  return (await adminGbIds(deps, accountId)).size > 0;
}

/** The GBs where the account has an order that goes ahead. */
async function orderedGbIds(deps: Deps, accountId: string): Promise<Set<string>> {
  const rows = await deps.db
    .selectDistinct({ gbId: orders.gbId })
    .from(orders)
    .where(and(eq(orders.accountId, accountId), ne(orders.status, 'cancelled')));
  return new Set(rows.map((r) => r.gbId));
}

/**
 * What the account may do in a GB. Once a GB stops taking orders, customers
 * without an order in it no longer see it; its admins always do.
 */
function accessNow(
  gb: Gb,
  account: Account,
  adminOf: Set<string>,
  entries: Awaited<ReturnType<typeof entriesOf>>,
  ordered: Set<string>,
) {
  const access = accessFor(gb, account, adminOf, entries);
  if (access === 'view' && (gb.status === 'closed' || gb.status === 'finished') && !ordered.has(gb.id)) {
    return 'none' as const;
  }
  return access;
}

/** The GBs an account can see, with what it may do in each. */
export async function gbsFor(deps: Deps, account: Account) {
  const [adminOf, entries, ordered] = await Promise.all([
    adminGbIds(deps, account.id),
    entriesOf(deps, account.id),
    orderedGbIds(deps, account.id),
  ]);
  const rows = await deps.db.select().from(gbs).orderBy(asc(gbs.position), asc(gbs.closesAt), asc(gbs.name));
  return rows
    .map((gb) => ({ gb, access: accessNow(gb, account, adminOf, entries, ordered) }))
    .filter((r) => r.access !== 'none');
}

/** One GB by its address, or a 404 when the account may not see it. */
export async function gbForAccount(deps: Deps, account: Account, slug: string) {
  const [gb] = await deps.db.select().from(gbs).where(eq(gbs.slug, slug));
  if (!gb) throw ApiError.notFound('Este GB no existe o no tienes acceso.');
  const [adminOf, entries, ordered] = await Promise.all([
    adminGbIds(deps, account.id),
    entriesOf(deps, account.id),
    orderedGbIds(deps, account.id),
  ]);
  const access = accessNow(gb, account, adminOf, entries, ordered);
  if (access === 'none') throw ApiError.notFound('Este GB no existe o no tienes acceso.');
  return { gb, access };
}

/** A GB the account administers, or a 404 (never a hint that it exists). */
export async function managedGb(deps: Deps, account: Account, gbId: string): Promise<Gb> {
  const [gb] = await deps.db.select().from(gbs).where(eq(gbs.id, gbId));
  if (gb) {
    if (account.isSuperadmin) return gb;
    const [row] = await deps.db
      .select()
      .from(gbAdmins)
      .where(and(eq(gbAdmins.gbId, gbId), eq(gbAdmins.accountId, account.id)));
    if (row) return gb;
  }
  throw ApiError.notFound('Este GB no existe o no lo administras.');
}

export async function managedGbs(deps: Deps, account: Account): Promise<Gb[]> {
  if (account.isSuperadmin) return deps.db.select().from(gbs).orderBy(asc(gbs.position), asc(gbs.name));
  const ids = [...(await adminGbIds(deps, account.id))];
  if (ids.length === 0) return [];
  return deps.db.select().from(gbs).where(inArray(gbs.id, ids)).orderBy(asc(gbs.position), asc(gbs.name));
}

/** Position for a new GB: before all the others, so it shows first. */
export async function firstPosition(deps: Pick<Deps, 'db'>): Promise<number> {
  const [row] = await deps.db.select({ min: sql<number | null>`min(${gbs.position})` }).from(gbs);
  return row?.min === null || row?.min === undefined ? 0 : Number(row.min) - 1;
}

/** A free address for a new GB: the name's slug, with -2, -3… when taken. */
export async function freeSlug(deps: Deps, wanted: string): Promise<string> {
  const base = slugify(wanted) || 'gb';
  for (let n = 1; n < 100; n += 1) {
    const slug = n === 1 ? base : `${base}-${n}`;
    const [taken] = await deps.db.select({ id: gbs.id }).from(gbs).where(eq(gbs.slug, slug));
    if (!taken) return slug;
  }
  throw ApiError.conflict('slug_taken', 'Ya hay muchos GB con ese nombre. Elige otro.');
}

/**
 * An existing, active, ordinary account by email. The root administrator is
 * never found this way: it does not appear anywhere.
 */
export async function accountByEmail(deps: Deps, rawEmail: string): Promise<Account> {
  const [account] = await deps.db
    .select()
    .from(accounts)
    .where(and(eq(accounts.email, normalizeEmail(rawEmail)), eq(accounts.isRoot, false)));
  if (!account) {
    throw ApiError.notFound(
      'No hay ninguna cuenta con ese correo. Pide a esa persona que cree su cuenta primero.',
    );
  }
  return account;
}

/** The entries of one list (of a GB, or global with gbId null), with emails. */
export async function listEntries(deps: Deps, gbId: string | null, kind: AccessKind) {
  return deps.db
    .select({
      id: accessEntries.id,
      email: accounts.email,
      note: accessEntries.note,
      createdAt: accessEntries.createdAt,
    })
    .from(accessEntries)
    .innerJoin(accounts, eq(accounts.id, accessEntries.accountId))
    .where(
      and(
        eq(accessEntries.kind, kind),
        gbId === null ? isNull(accessEntries.gbId) : eq(accessEntries.gbId, gbId),
        eq(accounts.isRoot, false),
      ),
    )
    .orderBy(asc(accounts.email));
}

export async function addEntry(
  deps: Deps,
  actor: Account,
  gbId: string | null,
  kind: AccessKind,
  email: string,
  note?: string,
) {
  const account = await accountByEmail(deps, email);
  await deps.db
    .insert(accessEntries)
    .values({
      kind,
      gbId,
      accountId: account.id,
      note: note ?? null,
      addedBy: actor.isRoot ? null : actor.id,
    })
    .onConflictDoNothing();
  return account;
}

export async function removeEntry(deps: Deps, gbId: string | null, entryId: string): Promise<boolean> {
  const removed = await deps.db
    .delete(accessEntries)
    .where(
      and(
        eq(accessEntries.id, entryId),
        gbId === null ? isNull(accessEntries.gbId) : eq(accessEntries.gbId, gbId),
      ),
    )
    .returning({ id: accessEntries.id });
  return removed.length > 0;
}

/** What a customer sees of a GB. */
export function publicGb(gb: Gb, access: 'admin' | 'view', lang: Lang = 'es') {
  return {
    id: gb.id,
    slug: gb.slug,
    name: localized(lang, gb.name, gb.nameEn),
    description: localized(lang, gb.description, gb.descriptionEn),
    currency: gb.currency,
    status: gb.status,
    closesAt: gb.closesAt,
    minUnits: gb.minUnits,
    isAdmin: access === 'admin',
  };
}

/** Everything about a GB, for its admins. */
export function staffGb(gb: Gb) {
  return { ...gb };
}

/**
 * A new GB, as a draft. An organiser who creates it becomes its admin, so it
 * shows among theirs; superadmins already reach every GB.
 */
export async function createGb(deps: Deps, actor: Account, name: string): Promise<Gb> {
  const slug = await freeSlug(deps, name);
  const position = await firstPosition(deps);
  return deps.db.transaction(async (tx) => {
    const [gb] = await tx
      .insert(gbs)
      .values({ name, slug, position, createdBy: actor.isRoot ? null : actor.id })
      .returning();
    if (!gb) throw new Error('GB not created');
    if (!actor.isSuperadmin) {
      await tx.insert(gbAdmins).values({ gbId: gb.id, accountId: actor.id, addedBy: actor.id });
    }
    return gb;
  });
}

/** Who may change a GB's team: superadmins, and organisers among its admins. */
export async function teamGb(deps: Deps, actor: Account, gbId: string): Promise<Gb> {
  const gb = await managedGb(deps, actor, gbId);
  if (!actor.isSuperadmin && !actor.isOrganizer) {
    throw ApiError.forbidden(
      'not_organizer',
      'Solo los organizadores y superadmins pueden cambiar el equipo.',
    );
  }
  return gb;
}

/** The admins of a GB (without the root administrator). */
export async function teamOf(deps: Pick<Deps, 'db'>, gbId: string) {
  return deps.db
    .select({ id: accounts.id, email: accounts.email })
    .from(gbAdmins)
    .innerJoin(accounts, eq(accounts.id, gbAdmins.accountId))
    .where(and(eq(gbAdmins.gbId, gbId), eq(accounts.isRoot, false)))
    .orderBy(asc(accounts.email));
}

/** Units ordered in a GB (orders that go ahead; testing fees are not units). */
export async function unitsOrdered(deps: Pick<Deps, 'db'>, gbId: string): Promise<number> {
  const [row] = await deps.db
    .select({ units: sql<number>`coalesce(sum(${orderItems.quantity}), 0)::int` })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(and(eq(orders.gbId, gbId), ne(orders.status, 'cancelled'), isNotNull(orderItems.variantId)));
  return row?.units ?? 0;
}

/** What closing a GB leaves behind, to show before doing it. */
export async function closePreview(deps: Pick<Deps, 'db'>, gb: Gb) {
  const [unpaid] = await deps.db
    .select({
      orders: sql<number>`count(*)::int`,
      cents: sql<number>`coalesce(sum(greatest(${orders.totalCents} - ${orders.paidCents}, 0)), 0)::int`,
    })
    .from(orders)
    .where(and(eq(orders.gbId, gb.id), inArray(orders.status, ['awaiting_payment', 'payment_review'])));
  const [carts] = await deps.db
    .select({ people: sql<number>`count(distinct ${cartItems.accountId})::int` })
    .from(cartItems)
    .where(eq(cartItems.gbId, gb.id));
  return {
    unpaidOrders: unpaid?.orders ?? 0,
    unpaidCents: unpaid?.cents ?? 0,
    cartsWithItems: carts?.people ?? 0,
    units: await unitsOrdered(deps, gb.id),
    minUnits: gb.minUnits,
  };
}
