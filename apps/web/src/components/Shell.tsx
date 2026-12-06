import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { meQuery } from '../features/auth/session';
import { inboxQuery, siteQuery } from '../features/testings/api';
import type { ReactNode } from 'react';
import { t } from '../i18n';

const icon = {
  home: <path d="M3 11l9-8 9 8M5 10v10h14V10" />,
  cart: (
    <>
      <circle cx="9" cy="20" r="1.5" />
      <circle cx="18" cy="20" r="1.5" />
      <path d="M2 3h3l2.6 12.4a2 2 0 0 0 2 1.6h8.2a2 2 0 0 0 2-1.6L21 7H6" />
    </>
  ),
  orders: <path d="M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 9-5V8" />,
  inbox: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 7l9 6 9-6" />
    </>
  ),
  account: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4 4-6 8-6s8 2 8 6" />
    </>
  ),
};

function Icon({ name }: { name: keyof typeof icon }) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {icon[name]}
    </svg>
  );
}

const tabs = [
  { to: '/', label: t('Inicio'), icon: 'home' },
  { to: '/carrito', label: t('Carrito'), icon: 'cart' },
  { to: '/pedidos', label: t('Pedidos'), icon: 'orders' },
  { to: '/buzon', label: t('Mensajes'), icon: 'inbox' },
  { to: '/cuenta', label: t('Cuenta'), icon: 'account' },
] as const;

/**
 * The customer layout: a top bar on desktop, a bottom tab bar on phones, the
 * page in between. Every tab has an icon and a word.
 */
export function CustomerShell({ children }: { children: ReactNode }) {
  const me = useQuery(meQuery);
  const inbox = useQuery(inboxQuery);
  const site = useQuery(siteQuery);
  const unread = inbox.data?.unread ?? 0;
  const phrase = me.data?.account?.securityPhrase;
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="hidden border-b border-line bg-surface md:block">
        <div className="mx-auto flex max-w-[1200px] items-center gap-4 px-6 py-3.5">
          <Link to="/" className="text-[22px] font-bold tracking-tight text-ink no-underline">
            veweb
          </Link>
          <nav aria-label={t('Principal')} className="flex gap-2">
            {tabs.map((tab) => (
              <Link
                key={tab.to}
                to={tab.to}
                className="rounded-[10px] px-3.5 py-2.5 font-medium text-ink-soft no-underline hover:bg-page"
                activeProps={{ className: 'bg-action-soft text-action font-bold' }}
                activeOptions={{ exact: tab.to === '/' }}
              >
                {tab.label}
                {tab.to === '/buzon' && unread > 0 ? ` (${unread})` : ''}
              </Link>
            ))}
            {me.data?.isAdmin && (
              <Link
                to="/staff"
                className="rounded-[10px] px-3.5 py-2.5 font-medium text-ink-soft no-underline hover:bg-page"
              >
                {t('Administración')}
              </Link>
            )}
          </nav>
        </div>
      </header>

      {site.data?.banner && (
        <div role="status" className="bg-ink px-4 py-2.5 text-center text-[15px] font-medium text-white">
          {site.data.banner}
        </div>
      )}
      <main className="mx-auto flex w-full max-w-[1200px] flex-1 flex-col gap-4 px-4 py-4 pb-24 md:px-6 md:py-7 md:pb-12">
        {phrase && (
          <p className="m-0 text-sm text-ink-muted">
            {t('Tu frase de seguridad:')}  <strong className="text-ink">{phrase}</strong>
            {t('. Si no la ves, no estás en la web buena.')}
          </p>
        )}
        {unread > 0 && (
          <Link
            to="/buzon"
            className="flex items-center justify-between gap-3 rounded-[var(--radius-control)] border-2 border-action bg-action-soft px-4 py-3 font-semibold text-action-ink no-underline md:hidden"
          >
            <span>
              {unread === 1 ? t('Tienes 1 mensaje nuevo') : t('Tienes {unread} mensajes nuevos', { unread })}
            </span>
            <span aria-hidden="true">→</span>
          </Link>
        )}
        {children}
      </main>

      <nav
        aria-label={t('Principal')}
        className="fixed inset-x-0 bottom-0 flex border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        {tabs.map((tab) => (
          <Link
            key={tab.to}
            to={tab.to}
            className="flex min-h-15 flex-1 flex-col items-center justify-center gap-1 text-xs font-medium text-ink-muted no-underline"
            activeProps={{ className: 'text-action font-bold' }}
            activeOptions={{ exact: tab.to === '/' }}
          >
            <span className="relative">
              <Icon name={tab.icon} />
              {tab.to === '/buzon' && unread > 0 && (
                <span className="absolute -top-1.5 -right-2.5 min-w-5 rounded-full bg-danger px-1 text-center text-[11px] leading-5 font-bold text-white">
                  {unread}
                </span>
              )}
            </span>
            {tab.label}
            {tab.to === '/buzon' && unread > 0 && (
              <span className="sr-only"> {t('({unread} sin leer)', { unread })}</span>
            )}
          </Link>
        ))}
      </nav>
    </div>
  );
}
