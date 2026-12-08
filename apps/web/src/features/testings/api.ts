import { queryOptions } from '@tanstack/react-query';
import { api, apiUpload } from '../../lib/api';

export interface Tier {
  name: string;
  costCents: number;
}

export interface CustomerTesting {
  id: string;
  title: string;
  productId: string | null;
  labName: string;
  description: string;
  feeCents: number;
  feeMode: 'mandatory' | 'optional';
  status: 'open' | 'closed' | 'reported' | 'cancelled';
  tiers: Tier[];
  potCents: number;
  covered: number;
  missingCents: number;
  mine: { orderId: string; paid: boolean; volunteer: boolean; drawn: boolean; topUpCents: number } | null;
  draw: { blockHash: string; candidates: number } | null;
  reports: { id: string; fileId: string; createdAt: string }[];
}

export interface StaffTesting {
  id: string;
  title: string;
  labName: string;
  description: string;
  productId: string | null;
  feeCents: number;
  feeMode: 'mandatory' | 'optional';
  status: 'open' | 'closed' | 'reported' | 'cancelled';
  settledAt: string | null;
  tiers: Tier[];
  potCents: number;
  covered: number;
  missingCents: number;
  draw: { blockHash: string; candidates: string[]; winner: string; at: string } | null;
  entries: {
    id: string;
    email: string | null;
    orderNumber: number;
    paid: boolean;
    amountCents: number;
    volunteer: boolean;
    winner: boolean;
    topUp: boolean;
  }[];
  reports: { id: string; fileId: string; createdAt: string }[];
}

export interface TestingInput {
  title: string;
  titleEn?: string;
  labName: string;
  description: string;
  descriptionEn?: string;
  productId: string | null;
  feeCents: number;
  feeMode: 'mandatory' | 'optional';
  tiers: Tier[];
}

export interface InboxMessage {
  id: string;
  title: string;
  body: string;
  link: string | null;
  read: boolean;
  createdAt: string;
}

export const customerTestingsQuery = (slug: string) =>
  queryOptions({
    queryKey: ['gb', slug, 'testings'],
    queryFn: () =>
      api<{ testings: CustomerTesting[] }>(`/gbs/${encodeURIComponent(slug)}/testings`).then(
        (r) => r.testings,
      ),
  });

export const staffTestingsQuery = (gbId: string) =>
  queryOptions({
    queryKey: ['staff', 'gb', gbId, 'testings'],
    queryFn: () => api<{ testings: StaffTesting[] }>(`/staff/gbs/${gbId}/testings`).then((r) => r.testings),
  });

export const inboxQuery = queryOptions({
  queryKey: ['inbox'],
  queryFn: () => api<{ unread: number; messages: InboxMessage[] }>('/inbox'),
  refetchInterval: 60_000,
});

export const siteQuery = queryOptions({
  queryKey: ['site'],
  queryFn: () => api<{ name: string; banner: string | null }>('/site'),
  staleTime: 5 * 60_000,
});

export const testingsApi = {
  join: (slug: string, testingId: string, extraCents: number, volunteer: boolean) =>
    api<{ order: { id: string } }>(`/gbs/${encodeURIComponent(slug)}/testings/${testingId}/join`, {
      body: { extraCents, volunteer },
    }),
  create: (gbId: string, body: TestingInput) => api(`/staff/gbs/${gbId}/testings`, { body }),
  setStatus: (gbId: string, id: string, status: 'open' | 'closed' | 'reported') =>
    api(`/staff/gbs/${gbId}/testings/${id}`, { method: 'PATCH', body: { status } }),
  draw: (gbId: string, id: string, blockHash: string) =>
    api(`/staff/gbs/${gbId}/testings/${id}/draw`, { body: { blockHash } }),
  uploadReport: (gbId: string, id: string, file: File) =>
    apiUpload(`/staff/gbs/${gbId}/testings/${id}/reports`, file),
  broadcast: (gbId: string, body: { title: string; body: string; audience: 'buyers' | 'paid' }) =>
    api<{ broadcast: { recipients: number } }>(`/staff/gbs/${gbId}/broadcasts`, { body }),
  markRead: () => api('/inbox/read', { method: 'POST' }),
  updateAccount: (body: { emailNotifications?: boolean; securityPhrase?: string | null }) =>
    api('/account', { method: 'PATCH', body }),
};
