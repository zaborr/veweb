export type GbStatus = 'draft' | 'open' | 'closed' | 'finished';
export type GbVisibility = 'visible' | 'hidden' | 'vip';

export interface GbAccessInput {
  status: GbStatus;
  visibility: GbVisibility;
  privateMode: boolean;
  /** The account administers this GB. */
  isGbAdmin: boolean;
  isSuperadmin: boolean;
  /** On the blocked list, of this GB or of every GB. */
  blocked: boolean;
  /** On the VIP list, of this GB or of every GB. */
  vip: boolean;
  /** On this GB's member list (private mode). */
  member: boolean;
}

/**
 * What an account may do with a GB:
 * - `admin`: run it (its admins and every superadmin);
 * - `view`: see it and, when open, buy;
 * - `none`: it does not exist for them.
 *
 * Admins always see their GB. For everyone else the GB must be past draft
 * and not hidden, they must not be blocked, a VIP-only GB needs the VIP list
 * and a private one its member list.
 */
export function gbAccess(input: GbAccessInput): 'admin' | 'view' | 'none' {
  if (input.isSuperadmin || input.isGbAdmin) return 'admin';
  if (input.blocked) return 'none';
  if (input.status === 'draft' || input.visibility === 'hidden') return 'none';
  if (input.visibility === 'vip' && !input.vip) return 'none';
  if (input.privateMode && !input.member) return 'none';
  return 'view';
}

/** Orders are taken only while the GB is open. */
/** Open, and its closing date (if any) not reached yet. */
export const takesOrders = (status: GbStatus, closesAt: Date | null = null, now: Date = new Date()) =>
  status === 'open' && (closesAt === null || closesAt.getTime() > now.getTime());

/** "Mi GB de Diciembre" → "mi-gb-de-diciembre". */
export function slugify(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
}
