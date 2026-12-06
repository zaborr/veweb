import { queryOptions } from '@tanstack/react-query';
import { api } from '../../lib/api';
import type { OrderStatus } from '../orders/api';

export type UserFilter = 'all' | 'active' | 'blocked' | 'claimable' | 'admins';

export interface UserRow {
  id: string;
  email: string | null;
  legacyUsername: string | null;
  status: 'active' | 'blocked' | 'claimable';
  isSuperadmin: boolean;
  gbAdmin: boolean;
  orders: number;
  createdAt: string;
  lastSignInAt: string | null;
}

export interface UserDetail {
  user: {
    id: string;
    email: string | null;
    emailVerified: boolean;
    legacyUsername: string | null;
    status: UserRow['status'];
    isSuperadmin: boolean;
    hasTotp: boolean;
    lockedUntil: string | null;
    createdAt: string;
    lastSignInAt: string | null;
  };
  adminOf: { id: string; name: string }[];
  lists: { id: string; kind: 'vip' | 'member' | 'blocked'; gbId: string | null; gbName: string | null }[];
  orders: {
    id: string;
    number: number;
    gbId: string;
    gbName: string;
    status: OrderStatus;
    totalCents: number;
    paidCents: number;
    currency: string;
    createdAt: string;
  }[];
}

export const usersQuery = (q: string, estado: UserFilter, pagina: number) =>
  queryOptions({
    queryKey: ['admin', 'users', q, estado, pagina],
    queryFn: () =>
      api<{ users: UserRow[]; total: number; pageSize: number }>(
        `/admin/users?q=${encodeURIComponent(q)}&estado=${estado}&pagina=${pagina}`,
      ),
    placeholderData: (previous) => previous,
  });

export const userQuery = (id: string) =>
  queryOptions({ queryKey: ['admin', 'user', id], queryFn: () => api<UserDetail>(`/admin/users/${id}`) });

export type UserAction = 'block' | 'unblock' | 'reset-link' | 'sign-out' | 'reset-totp';

export const usersApi = {
  act: (id: string, action: UserAction) =>
    api<{ status?: string; link?: string } | undefined>(`/admin/users/${id}/${action}`, { method: 'POST' }),
};
