import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { staffSummaryQuery } from '../features/orders/api';

const item =
  'flex min-h-11 items-center rounded-[10px] px-3 text-[15px] font-medium text-ink-soft no-underline hover:bg-page';
const active = { className: 'bg-action-soft !text-action font-bold' };

/**
 * Admin layout: a side menu on desktop; on phones the same items in a short
 * row on top, so the page starts right away.
 */
export function StaffShell({ children, isSuperadmin }: { children: ReactNode; isSuperadmin: boolean }) {
  return (
    <div className="flex min-h-dvh flex-wrap bg-page">
      <aside className="box-border flex max-w-full flex-[1_1_220px] flex-col gap-1 border-b border-line bg-surface px-3 py-2 md:border-r md:border-b-0 md:py-5">
        <span className="hidden px-3 pb-3 text-xl font-bold md:block">veweb · admin</span>
        <nav aria-label="Administración" className="flex flex-wrap gap-1 md:flex-col">
          <Link to="/staff" className={item} activeProps={active} activeOptions={{ exact: true }}>
            Mis GB
          </Link>
          <Link to="/staff/invitaciones" className={item} activeProps={active}>
            Invitaciones
          </Link>
          {isSuperadmin && (
            <Link to="/staff/usuarios" className={item} activeProps={active}>
              Usuarios
            </Link>
          )}
          {isSuperadmin && (
            <Link to="/staff/servidor" className={item} activeProps={active}>
              Servidor
            </Link>
          )}
          {isSuperadmin && (
            <Link to="/admin" className={item} activeProps={active}>
              Plataforma
            </Link>
          )}
          <Link to="/" className={item}>
            Volver a la web
          </Link>
        </nav>
      </aside>
      <main className="box-border flex min-w-0 flex-[999_1_640px] flex-col gap-5 p-4 md:p-7">{children}</main>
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

/**
 * Tabs of one GB. One row that scrolls sideways on phones; the tabs with work
 * waiting (payments to review, orders to ship) show how much.
 */
export function GbTabs({ id }: { id: string }) {
  const summary = useQuery(staffSummaryQuery(id));
  const tab =
    'shrink-0 whitespace-nowrap rounded-[10px] px-3.5 py-2.5 text-[15px] font-medium text-ink-soft no-underline hover:bg-surface';
  return (
    <nav
      aria-label="Secciones del GB"
      className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:flex-wrap md:overflow-visible md:px-0"
    >
      <Link
        to="/staff/gb/$id"
        params={{ id }}
        className={tab}
        activeProps={active}
        activeOptions={{ exact: true }}
      >
        Resumen y ajustes
      </Link>
      <Link to="/staff/gb/$id/pagos" params={{ id }} className={tab} activeProps={active}>
        Pagos por revisar
        <Count n={summary.data?.paymentsToReview} label="por revisar" />
      </Link>
      <Link to="/staff/gb/$id/pedidos" params={{ id }} className={tab} activeProps={active}>
        Pedidos
        <Count n={summary.data?.toShip} label="para enviar" />
      </Link>
      <Link to="/staff/gb/$id/productos" params={{ id }} className={tab} activeProps={active}>
        Productos
      </Link>
      <Link to="/staff/gb/$id/envio-y-pagos" params={{ id }} className={tab} activeProps={active}>
        Envío y formas de pago
      </Link>
      <Link to="/staff/gb/$id/testings" params={{ id }} className={tab} activeProps={active}>
        Testings
      </Link>
      <Link to="/staff/gb/$id/mensajes" params={{ id }} className={tab} activeProps={active}>
        Mensajes
      </Link>
      <Link to="/staff/gb/$id/listas" params={{ id }} className={tab} activeProps={active}>
        Listas de acceso
      </Link>
    </nav>
  );
}
