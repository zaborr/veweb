import { queryOptions } from '@tanstack/react-query';
import { api } from '../../lib/api';

export interface Invitation {
  id: string;
  kind: 'personal' | 'group';
  email: string | null;
  maxUses: number;
  uses: number;
  expiresAt: string | null;
  note: string | null;
  claimUsername: string | null;
  state: 'active' | 'used' | 'expired' | 'revoked';
  createdAt: string;
}

export interface ClaimableAccount {
  id: string;
  legacyUsername: string;
  hasPassword: boolean;
  orders: number;
}

export interface InvitationInput {
  kind: 'personal' | 'group';
  email?: string | null;
  maxUses?: number;
  expiresInDays: number;
  note?: string | null;
  claimAccountId?: string;
}

export const invitationsQuery = queryOptions({
  queryKey: ['invitations'],
  queryFn: () => api<{ invitations: Invitation[] }>('/invitations'),
});

export const invitationsApi = {
  create: (input: InvitationInput) => api<{ id: string; link: string }>('/invitations', { body: input }),
  revoke: (id: string) => api<void>(`/invitations/${id}`, { method: 'DELETE' }),
  claimable: (q: string) =>
    api<{ accounts: ClaimableAccount[] }>(`/invitations/claimable?q=${encodeURIComponent(q)}`),
};
