import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';

const item =
  'flex min-h-11 items-center rounded-[10px] px-3 text-[15px] font-medium text-ink-soft no-underline hover:bg-page';
const active = { className: 'bg-action-soft !text-action font-bold' };

/**
 * Admin layout: a side menu on desktop that sits on top of the page on
 * phones, and the page.
 */
export function StaffShell({ children, isSuperadmin }: { children: ReactNode; isSuperadmin: boolean }) {
  return (
    <div className="flex min-h-dvh flex-wrap bg-page">
      <aside className="box-border flex max-w-full flex-[1_1_220px] flex-col gap-1 border-r border-line bg-surface px-3 py-5">
        <span className="px-3 pb-3 text-xl font-bold">veweb · admin</span>
        <nav aria-label="Administración" className="flex flex-col gap-1">
          <Link to="/staff" className={item} activeProps={active} activeOptions={{ exact: true }}>
            Mis GB
          </Link>
          <Link to="/staff/invitaciones" className={item} activeProps={active}>
            Invitaciones
          </Link>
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

/** Tabs of one GB: summary, products, lists. */
export function GbTabs({ id }: { id: string }) {
  const tab =
    'rounded-[10px] px-3.5 py-2.5 text-[15px] font-medium text-ink-soft no-underline hover:bg-surface';
  return (
    <nav aria-label="Secciones del GB" className="flex flex-wrap gap-2">
      <Link
        to="/staff/gb/$id"
        params={{ id }}
        className={tab}
        activeProps={active}
        activeOptions={{ exact: true }}
      >
        Resumen y ajustes
      </Link>
      <Link to="/staff/gb/$id/pedidos" params={{ id }} className={tab} activeProps={active}>
        Pedidos
      </Link>
      <Link to="/staff/gb/$id/pagos" params={{ id }} className={tab} activeProps={active}>
        Pagos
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
