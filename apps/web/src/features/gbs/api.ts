import { queryOptions } from '@tanstack/react-query';
import { api, apiUpload } from '../../lib/api';
import { t } from '../../i18n';

export type GbStatus = 'draft' | 'open' | 'closed' | 'finished';
export type AccessKind = 'vip' | 'member' | 'blocked';

export interface PublicGb {
  id: string;
  slug: string;
  name: string;
  description: string;
  currency: string;
  status: GbStatus;
  closesAt: string | null;
  minUnits: number | null;
  /** Units ordered so far, when there is a minimum. */
  units?: number | null;
  isAdmin: boolean;
}

export interface StaffGb extends Omit<PublicGb, 'isAdmin'> {
  /** English versions of the organiser's texts (null: the Spanish one). */
  nameEn: string | null;
  descriptionEn: string | null;
  termsEn: string | null;
  orderFeeCents: number;
  checkoutFields: { label: string; required: boolean }[];
  visibility: 'visible' | 'hidden' | 'vip';
  privateMode: boolean;
  terms: string;
  termsVersion: number;
  autoCancelHours: number;
}

export interface Tier {
  minQuantity: number;
  unitPriceCents: number;
}

export interface Variant {
  id: string;
  name: string;
  priceCents: number;
  stock: number | null;
  active: boolean;
  tiers: Tier[];
}

export interface Product {
  id: string;
  categoryId: string | null;
  name: string;
  description: string;
  /** Only for admins: the English versions. */
  nameEn?: string | null;
  descriptionEn?: string | null;
  imageUrl: string | null;
  imageFileId: string | null;
  visible: boolean;
  position: number;
  variants: Variant[];
}

export interface Category {
  id: string;
  name: string;
  nameEn?: string | null;
  position: number;
}

export interface Catalog {
  categories: Category[];
  products: Product[];
}

export interface ProductInput {
  name: string;
  description: string;
  nameEn: string;
  descriptionEn: string;
  categoryId: string | null;
  imageFileId: string | null;
  visible: boolean;
  variants: { id?: string; name: string; priceCents: number; stock: number | null; tiers: Tier[] }[];
}

export interface AccessEntry {
  id: string;
  email: string;
  note: string | null;
}

export const STATUS_LABEL: Record<GbStatus, string> = {
  draft: t('Borrador'),
  open: t('Abierto'),
  closed: t('Cerrado'),
  finished: t('Terminado'),
};

export const LIST_LABEL: Record<AccessKind, string> = {
  vip: t('Club VIP'),
  member: t('Miembros (modo privado)'),
  blocked: t('Bloqueados'),
};

export const customerGbsQuery = queryOptions({
  queryKey: ['gbs'],
  queryFn: () => api<{ gbs: PublicGb[] }>('/gbs').then((r) => r.gbs),
});

export const customerGbQuery = (slug: string) =>
  queryOptions({
    queryKey: ['gb', slug],
    queryFn: () => api<{ gb: PublicGb }>(`/gbs/${encodeURIComponent(slug)}`).then((r) => r.gb),
  });

export const customerCatalogQuery = (slug: string) =>
  queryOptions({
    queryKey: ['gb', slug, 'catalog'],
    queryFn: () => api<Catalog>(`/gbs/${encodeURIComponent(slug)}/catalog`),
  });

export const staffGbsQuery = queryOptions({
  queryKey: ['staff', 'gbs'],
  queryFn: () => api<{ gbs: StaffGb[] }>('/staff/gbs').then((r) => r.gbs),
});

export const staffGbQuery = (id: string) =>
  queryOptions({
    queryKey: ['staff', 'gb', id],
    queryFn: () => api<{ gb: StaffGb }>(`/staff/gbs/${id}`).then((r) => r.gb),
  });

export const staffCatalogQuery = (id: string) =>
  queryOptions({
    queryKey: ['staff', 'gb', id, 'catalog'],
    queryFn: () => api<Catalog>(`/staff/gbs/${id}/catalog`),
  });

export const staffListQuery = (id: string | null, kind: AccessKind) =>
  queryOptions({
    queryKey: ['access', id ?? 'global', kind],
    queryFn: () =>
      api<{ entries: AccessEntry[] }>(id ? `/staff/gbs/${id}/access/${kind}` : `/admin/access/${kind}`).then(
        (r) => r.entries,
      ),
  });

export const staffApi = {
  updateGb: (id: string, body: Partial<StaffGb>) =>
    api<{ gb: StaffGb }>(`/staff/gbs/${id}`, { method: 'PATCH', body }),
  setStatus: (id: string, action: 'open' | 'close' | 'finish') =>
    api<{ gb: StaffGb }>(`/staff/gbs/${id}/status`, { body: { action } }),
  addCategory: (id: string, name: string, nameEn: string) =>
    api(`/staff/gbs/${id}/categories`, { body: { name, nameEn } }),
  orderCategories: (id: string, ids: string[]) =>
    api(`/staff/gbs/${id}/categories/order`, { method: 'PUT', body: { ids } }),
  orderProducts: (id: string, ids: string[]) =>
    api(`/staff/gbs/${id}/products/order`, { method: 'PUT', body: { ids } }),
  orderGbs: (ids: string[]) => api('/admin/gbs/order', { method: 'PUT', body: { ids } }),
  deleteCategory: (id: string, categoryId: string) =>
    api(`/staff/gbs/${id}/categories/${categoryId}`, { method: 'DELETE' }),
  createProduct: (id: string, body: ProductInput) =>
    api<{ id: string }>(`/staff/gbs/${id}/products`, { body }),
  updateProduct: (id: string, productId: string, body: ProductInput) =>
    api<{ id: string }>(`/staff/gbs/${id}/products/${productId}`, { method: 'PUT', body }),
  deleteProduct: (id: string, productId: string) =>
    api(`/staff/gbs/${id}/products/${productId}`, { method: 'DELETE' }),
  uploadImage: (id: string, file: File) =>
    apiUpload<{ id: string; url: string }>(`/staff/gbs/${id}/images`, file),
  addToList: (id: string | null, kind: AccessKind, email: string) =>
    api(id ? `/staff/gbs/${id}/access/${kind}` : `/admin/access/${kind}`, { body: { email } }),
  removeFromList: (id: string | null, kind: AccessKind, entryId: string) =>
    api(id ? `/staff/gbs/${id}/access/${kind}/${entryId}` : `/admin/access/${kind}/${entryId}`, {
      method: 'DELETE',
    }),
};

export const adminApi = {
  createGb: (name: string) => api<{ gb: StaffGb }>('/staff/gbs', { body: { name } }),
  admins: (gbId: string) => api<{ admins: { id: string; email: string }[] }>(`/staff/gbs/${gbId}/team`),
  addAdmin: (gbId: string, email: string) => api(`/staff/gbs/${gbId}/team`, { body: { email } }),
  removeAdmin: (gbId: string, accountId: string) =>
    api(`/staff/gbs/${gbId}/team/${accountId}`, { method: 'DELETE' }),
  organizers: () => api<{ organizers: { id: string; email: string }[] }>('/admin/organizers'),
  addOrganizer: (email: string) => api('/admin/organizers', { body: { email } }),
  removeOrganizer: (accountId: string) => api(`/admin/organizers/${accountId}`, { method: 'DELETE' }),
  superadmins: () => api<{ superadmins: { id: string; email: string }[] }>('/admin/superadmins'),
  addSuperadmin: (email: string) => api('/admin/superadmins', { body: { email } }),
  removeSuperadmin: (accountId: string) => api(`/admin/superadmins/${accountId}`, { method: 'DELETE' }),
  settings: () =>
    api<{ settings: { registrationMode: 'open' | 'invite'; retentionDays: number; banner: string | null } }>(
      '/admin/settings',
    ),
  updateSettings: (body: {
    registrationMode?: 'open' | 'invite';
    retentionDays?: number;
    banner?: string | null;
  }) => api('/admin/settings', { method: 'PATCH', body }),
};
