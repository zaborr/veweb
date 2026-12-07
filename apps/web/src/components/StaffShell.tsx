import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { staffSummaryQuery } from '../features/orders/api';
import { LanguagePicker } from './LanguagePicker';
import { t } from '../i18n';

const item =
  'flex min-h-11 items-center rounded-[10px] px-3 text-[15px] font-medium text-ink-soft no-underline hover:bg-page';
const active = { className: 'bg-action-soft !text-action font-bold' };

/** The admin menu items; the same on desktop (side) and phones (sheet). */
function MenuItems({ isSuperadmin, onPick }: { isSuperadmin: boolean; onPick?: () => void }) {
  return (
    <>
      <Link
        to="/staff"
        className={item}
        activeProps={active}
        activeOptions={{ exact: true }}
        onClick={onPick}
      >
        {t('Mis GB')}
      </Link>
      <Link to="/staff/invitaciones" className={item} activeProps={active} onClick={onPick}>
        {t('Invitaciones')}
      </Link>
      {isSuperadmin && (
        <>
          <Link to="/staff/usuarios" className={item} activeProps={active} onClick={onPick}>
            {t('Usuarios')}
          </Link>
          <Link to="/staff/servidor" className={item} activeProps={active} onClick={onPick}>
            {t('Servidor')}
          </Link>
          <Link to="/admin" className={item} activeProps={active} onClick={onPick}>
            {t('Plataforma')}
          </Link>
        </>
      )}
      <LanguagePicker className="px-3 py-1" />
      <Link to="/" className={item} onClick={onPick}>
        {t('← Volver a la web')}
      </Link>
    </>
  );
}

/**
 * Admin layout. Desktop: a side menu. Phones: a thin bar with a Menú button
 * that opens the same items as a list, so the page starts right below it.
 */
export function StaffShell({ children, isSuperadmin }: { children: ReactNode; isSuperadmin: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex min-h-dvh flex-col bg-page md:flex-row">
      <header className="sticky top-0 z-20 border-b border-line bg-surface md:hidden">
        <div className="flex items-center justify-between px-4 py-2">
          <span className="text-lg font-bold">veweb · admin</span>
          <button
            type="button"
            className="flex min-h-11 items-center gap-2 rounded-[10px] border border-line px-3.5 text-[15px] font-semibold"
            aria-expanded={open}
            aria-controls="staff-menu"
            onClick={() => setOpen(!open)}
          >
            <span aria-hidden="true">{open ? '✕' : '☰'}</span>
            {t('Menú')}
          </button>
        </div>
        {open && (
          <nav
            id="staff-menu"
            aria-label={t('Administración')}
            className="flex flex-col gap-1 border-t border-line px-3 py-2"
          >
            <MenuItems isSuperadmin={isSuperadmin} onPick={() => setOpen(false)} />
          </nav>
        )}
      </header>
      <aside className="hidden w-[230px] flex-none flex-col gap-1 border-r border-line bg-surface px-3 py-5 md:flex">
        <span className="px-3 pb-3 text-xl font-bold">veweb · admin</span>
        <nav aria-label={t('Administración')} className="flex flex-col gap-1">
          <MenuItems isSuperadmin={isSuperadmin} />
        </nav>
      </aside>
      <main className="box-border flex min-w-0 flex-1 flex-col gap-5 p-4 md:p-7">{children}</main>
    </div>
  );
}

/** A small count next to a tab: work waiting there. */
function Count({ n, label }: { n: number | undefined; label: string }) {
  if (!n) return null;
  return (
    <span className="ml-1.5 inline-block min-w-5 rounded-full bg-danger px-1.5 text-center text-xs leading-5 font-bold text-white">
      {n}
      <span className="sr-only"> {label}</span>
    </span>
  );
}

const GB_SECTIONS = [
  { to: '/staff/gb/$id', label: t('Resumen y ajustes'), exact: true },
  { to: '/staff/gb/$id/pagos', label: t('Pagos por revisar'), count: 'payments' },
  { to: '/staff/gb/$id/pedidos', label: t('Pedidos'), count: 'ship' },
  { to: '/staff/gb/$id/compradores', label: t('Compradores') },
  { to: '/staff/gb/$id/productos', label: t('Productos') },
  { to: '/staff/gb/$id/envio-y-pagos', label: t('Envío y formas de pago') },
  { to: '/staff/gb/$id/testings', label: t('Testings') },
  { to: '/staff/gb/$id/mensajes', label: t('Mensajes') },
  { to: '/staff/gb/$id/listas', label: t('Listas de acceso') },
] as const;

/**
 * Sections of one GB. Desktop: tabs. Phones: one big "Sección" selector, so
 * nothing is cut off at the edge. Payments to review and orders to ship show
 * how many wait.
 */
export function GbTabs({ id }: { id: string }) {
  const summary = useQuery(staffSummaryQuery(id));
  const navigate = useNavigate();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const counts = { payments: summary.data?.paymentsToReview, ship: summary.data?.toShip };
  const hrefOf = (to: string) => to.replace('$id', id);
  const current =
    GB_SECTIONS.find((s) => !('exact' in s) && path.startsWith(hrefOf(s.to))) ??
    GB_SECTIONS.find(
      (s) =>
        (path.includes('/producto/') && s.to.endsWith('/productos')) ||
        (path.includes('/pedido/') && s.to.endsWith('/pedidos')) ||
        (path.includes('/comprador/') && s.to.endsWith('/compradores')),
    ) ??
    GB_SECTIONS[0];
  const tab =
    'whitespace-nowrap rounded-[10px] px-3.5 py-2.5 text-[15px] font-medium text-ink-soft no-underline hover:bg-surface';
  return (
    <>
      <label className="flex flex-col gap-1.5 text-[15px] font-semibold md:hidden">
        {t('Sección')}
        <select
          className="min-h-12 rounded-[var(--radius-control)] border border-[#9ca3af] bg-surface px-3 text-base"
          value={current.to}
          onChange={(e) =>
            void navigate({ to: e.target.value as (typeof GB_SECTIONS)[number]['to'], params: { id } })
          }
        >
          {GB_SECTIONS.map((s) => {
            const n = 'count' in s ? counts[s.count] : undefined;
            return (
              <option key={s.to} value={s.to}>
                {s.label}
                {n ? ` (${n})` : ''}
              </option>
            );
          })}
        </select>
      </label>
      <nav aria-label={t('Secciones del GB')} className="hidden flex-wrap gap-2 md:flex">
        {GB_SECTIONS.map((s) => (
          <Link
            key={s.to}
            to={s.to}
            params={{ id }}
            className={tab}
            activeProps={active}
            activeOptions={{ exact: 'exact' in s }}
          >
            {s.label}
            {'count' in s && (
              <Count
                n={counts[s.count]}
                label={s.count === 'payments' ? t('por revisar') : t('para enviar')}
              />
            )}
          </Link>
        ))}
      </nav>
    </>
  );
}
