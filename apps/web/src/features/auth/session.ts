import { queryOptions, useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { hasChosenLang, isLang, lang, setLang } from '../../i18n';

export interface Me {
  id: string;
  email: string | null;
  emailVerified: boolean;
  needsEmail: boolean;
  isSuperadmin: boolean;
  isOrganizer: boolean;
  isRoot: boolean;
  hasTotp: boolean;
  securityPhrase: string | null;
  emailNotifications: boolean;
  language: string;
}

export interface MeResponse {
  account: Me | null;
  /** Administers a GB or is a superadmin. */
  isAdmin?: boolean;
  elevated?: boolean;
  secondStep?: 'none' | 'code' | 'setup';
}

export type SecondStep = 'none' | 'code' | 'setup';

/**
 * Device and account keep the same language: a language picked on this
 * device goes to the account; otherwise the device takes the account's (for
 * example, the one a bot user had in the bot).
 */
function syncLanguage(account: Me | null) {
  if (!account || !isLang(account.language) || account.language === lang()) return;
  if (hasChosenLang()) {
    void api('/account', { method: 'PATCH', body: { language: lang() } }).catch(() => undefined);
    return;
  }
  setLang(account.language, false);
  // Reload only if it was kept, or the page would reload again and again.
  if (hasChosenLang() && typeof window !== 'undefined') window.location.reload();
}

export const meQuery = queryOptions({
  queryKey: ['me'],
  queryFn: async () => {
    const me = await api<MeResponse>('/auth/me');
    syncLanguage(me.account);
    return me;
  },
  staleTime: 60_000,
});

export function useMe() {
  return useQuery(meQuery);
}

export const authApi = {
  signIn: (identifier: string, password: string) =>
    api<{ account: Me; secondStep: SecondStep }>('/auth/signin', { body: { identifier, password } }),
  signUp: (email: string, password: string, invitation?: string) =>
    api<{ account: Me }>('/auth/signup', {
      body: { email, password, ...(invitation ? { invitation } : {}) },
    }),
  signOut: () => api<void>('/auth/signout', { method: 'POST' }),
  registration: (invitation?: string) =>
    api<{ mode: 'open' | 'invite'; invitation: { valid: boolean; email: string | null } | null }>(
      `/auth/registration${invitation ? `?invitacion=${encodeURIComponent(invitation)}` : ''}`,
    ),
  claim: (email: string) => api<{ account: Me }>('/auth/claim', { body: { email } }),
  verifyEmail: (token: string) => api<void>('/auth/verify-email', { body: { token } }),
  resendVerification: () => api<void>('/auth/resend-verification', { method: 'POST' }),
  forgotPassword: (email: string) => api<void>('/auth/forgot-password', { body: { email } }),
  resetPassword: (token: string, password: string) =>
    api<void>('/auth/reset-password', { body: { token, password } }),
  secondStep: (code: string) => api<{ elevated: boolean }>('/auth/second-step', { body: { code } }),
  totpSetup: () => api<{ secret: string; otpauthUrl: string }>('/auth/totp/setup', { method: 'POST' }),
  totpConfirm: (code: string) => api<{ recoveryCodes: string[] }>('/auth/totp/confirm', { body: { code } }),
};
