import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, Link } from '@tanstack/react-router';
import { useState } from 'react';
import { Badge, Button, Card, Field, Notice } from '../components/ui';
import { ORDER_STATUS } from '../features/orders/api';
import {
  userQuery,
  usersApi,
  usersQuery,
  type UserAction,
  type UserFilter,
  type UserRow,
} from '../features/users/api';
import { errorMessage } from '../lib/api';
import { day, money } from '../lib/format';
import { t } from '../i18n';

const FILTERS: { value: UserFilter; label: string }[] = [
  { value: 'all', label: t('Todos') },
  { value: 'active', label: t('Activos') },
  { value: 'claimable', label: t('Del bot, sin reclamar') },
  { value: 'admins', label: t('Administradores') },
  { value: 'blocked', label: t('Bloqueados') },
];

function StatusBadge({ status }: { status: UserRow['status'] }) {
  if (status === 'blocked') return <Badge tone="warn">{t('Bloqueado')}</Badge>;
  if (status === 'claimable') return <Badge>{t('Sin reclamar')}</Badge>;
  return null;
}

const name = (u: { email: string | null; legacyUsername: string | null }) =>
  u.email ?? u.legacyUsername ?? '—';

export function UsersPage() {
  const [q, setQ] = useState('');
  const [estado, setEstado] = useState<UserFilter>('all');
  const [pagina, setPagina] = useState(1);
  const list = useQuery(usersQuery(q.trim(), estado, pagina));
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1;
  return (
    <>
      <h1 className="m-0 text-[28px] tracking-tight">{t('Usuarios')}</h1>
      <Card>
        <Field
          label={t('Buscar por correo o usuario del bot')}
          placeholder={t('ana@… o @usuario')}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPagina(1);
          }}
        />
        <div className="flex flex-wrap gap-2" role="group" aria-label={t('Mostrar')}>
          {FILTERS.map((f) => (
            <Button
              key={f.value}
              tone={estado === f.value ? 'primary' : 'secondary'}
              aria-pressed={estado === f.value}
              onClick={() => {
                setEstado(f.value);
                setPagina(1);
              }}
            >
              {f.label}
            </Button>
          ))}
        </div>
        {list.data && (
          <span className="text-sm text-ink-muted">
            {list.data.total === 1 ? t('1 usuario') : t('{total} usuarios', { total: list.data.total })}
          </span>
        )}
      </Card>
      {list.isError && <Notice tone="danger">{errorMessage(list.error)}</Notice>}
      <div className="flex flex-col gap-2">
        {list.data?.users.map((u) => (
          <Link
            key={u.id}
            to="/staff/usuarios/$userId"
            params={{ userId: u.id }}
            className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-card)] border border-line bg-surface p-3.5 text-ink no-underline"
          >
            <span className="flex min-w-0 flex-col">
              <strong className="truncate">{name(u)}</strong>
              <span className="text-sm text-ink-muted">
                {t('{a} · desde {b} {c}', {
                  a: u.orders === 1 ? t('1 pedido') : t('{orders} pedidos', { orders: u.orders }),
                  b: day(u.createdAt),
                  c: u.lastSignInAt ? ` ${t('· entró {a}', { a: day(u.lastSignInAt) })}` : '',
                })}
              </span>
            </span>
            <span className="flex flex-wrap gap-1.5">
              {u.isSuperadmin && <Badge tone="info">{t('Superadmin')}</Badge>}
              {u.gbAdmin && <Badge tone="info">{t('Admin de GB')}</Badge>}
              <StatusBadge status={u.status} />
            </span>
          </Link>
        ))}
      </div>
      {pages > 1 && (
        <div className="flex items-center gap-3">
          <Button tone="secondary" disabled={pagina <= 1} onClick={() => setPagina(pagina - 1)}>
            {t('← Anterior')}
          </Button>
          <span className="text-[15px]">{t('Página {pagina} de {pages}', { pagina, pages })}</span>
          <Button tone="secondary" disabled={pagina >= pages} onClick={() => setPagina(pagina + 1)}>
            {t('Siguiente →')}
          </Button>
        </div>
      )}
    </>
  );
}

const detailRoute = getRouteApi('/staff/staff/usuarios/$userId');

const ACTIONS: Record<UserAction, { label: string; confirm?: string; done: string }> = {
  block: {
    label: t('Bloquear la cuenta'),
    confirm: t('No podrá entrar y se cerrarán sus sesiones. Sus pedidos no cambian. ¿Bloquear?'),
    done: t('Cuenta bloqueada.'),
  },
  unblock: { label: t('Desbloquear'), done: t('Cuenta desbloqueada.') },
  'reset-link': { label: t('Enlace para nueva contraseña'), done: t('Enlace creado.') },
  'sign-out': {
    label: t('Cerrar sus sesiones'),
    confirm: t('¿Cerrar la sesión en todos sus aparatos?'),
    done: t('Sesiones cerradas.'),
  },
  'reset-totp': {
    label: t('Quitar su app de códigos'),
    confirm: t(
      'Tendrá que volver a configurar la app de códigos la próxima vez que entre a la administración. ¿Seguimos?',
    ),
    done: t('App de códigos quitada.'),
  },
};

const LIST_NAME = { vip: 'VIP', member: t('Miembro'), blocked: t('Bloqueado') } as const;

export function UserPage() {
  const { userId } = detailRoute.useParams();
  const detail = useQuery(userQuery(userId));
  const queryClient = useQueryClient();
  const [message, setMessage] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const act = useMutation({
    mutationFn: (action: UserAction) => usersApi.act(userId, action),
    onSuccess: async (res, action) => {
      setMessage(ACTIONS[action].done);
      setLink(res?.link ?? null);
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
  });
  const run = (action: UserAction) => {
    const question = ACTIONS[action].confirm;
    if (question && !window.confirm(question)) return;
    setMessage(null);
    setLink(null);
    act.mutate(action);
  };
  if (detail.isError) return <Notice tone="danger">{errorMessage(detail.error)}</Notice>;
  if (!detail.data) return <p>{t('Cargando…')}</p>;
  const { user, adminOf, lists, orders } = detail.data;
  return (
    <>
      <Link to="/staff/usuarios" className="text-[15px] font-semibold text-action">
        {t('← Usuarios')}
      </Link>
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="m-0 text-[26px] tracking-tight break-all">{name(user)}</h1>
        {user.isSuperadmin && <Badge tone="info">{t('Superadmin')}</Badge>}
        <StatusBadge status={user.status} />
      </div>
      {act.isError && <Notice tone="danger">{errorMessage(act.error)}</Notice>}
      {message && (
        <Notice tone="ok" title={message}>
          {link && (
            <>
              <span>{t('Envíaselo por un canal de confianza. Vale 24 horas y una sola vez.')}</span>
              <code className="break-all rounded-[8px] bg-surface p-2 text-[14px]">{link}</code>
              <Button className="self-start" onClick={() => void navigator.clipboard?.writeText(link)}>
                {t('Copiar el enlace')}
              </Button>
            </>
          )}
        </Notice>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h2 className="m-0 text-lg">{t('Cuenta')}</h2>
          <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[15px]">
            <dt className="text-ink-muted">{t('Correo')}</dt>
            <dd className="m-0 break-all">
              {user.email ?? '—'}{' '}
              {user.email && (user.emailVerified ? t('(confirmado)') : t('(sin confirmar)'))}
            </dd>
            <dt className="text-ink-muted">{t('Usuario del bot')}</dt>
            <dd className="m-0">{user.legacyUsername ?? '—'}</dd>
            <dt className="text-ink-muted">{t('Alta')}</dt>
            <dd className="m-0">{day(user.createdAt)}</dd>
            <dt className="text-ink-muted">{t('Última entrada')}</dt>
            <dd className="m-0">{user.lastSignInAt ? day(user.lastSignInAt) : t('Nunca')}</dd>
            <dt className="text-ink-muted">{t('App de códigos')}</dt>
            <dd className="m-0">{user.hasTotp ? t('Configurada') : 'No'}</dd>
          </dl>
          {user.lockedUntil && new Date(user.lockedUntil) > new Date() && (
            <Notice tone="warn">{t('Bloqueada un rato por demasiados intentos fallidos.')}</Notice>
          )}
        </Card>

        <Card>
          <h2 className="m-0 text-lg">{t('Acciones')}</h2>
          <div className="flex flex-wrap gap-2">
            {user.status === 'active' && (
              <Button
                tone="secondary"
                busy={act.isPending && act.variables === 'reset-link'}
                onClick={() => run('reset-link')}
              >
                {ACTIONS['reset-link'].label}
              </Button>
            )}
            {user.status !== 'blocked' && (
              <Button tone="secondary" onClick={() => run('sign-out')}>
                {ACTIONS['sign-out'].label}
              </Button>
            )}
            {user.hasTotp && (
              <Button tone="secondary" onClick={() => run('reset-totp')}>
                {ACTIONS['reset-totp'].label}
              </Button>
            )}
            {user.status === 'blocked' ? (
              <Button onClick={() => run('unblock')}>{ACTIONS.unblock.label}</Button>
            ) : (
              <Button tone="danger" onClick={() => run('block')}>
                {ACTIONS.block.label}
              </Button>
            )}
          </div>
          {user.status === 'claimable' && (
            <p className="m-0 text-sm text-ink-muted">
              {t('Para entregarle la cuenta, crea su enlace en')}
              <Link to="/staff/invitaciones" className="font-semibold text-action">
                {t('Invitaciones')}
              </Link>
              .
            </p>
          )}
          <p className="m-0 text-sm text-ink-muted">
            {t('Para hacerle superadmin o admin de un GB, usa')}
            <Link to="/admin" className="font-semibold text-action">
              {t('Plataforma')}
            </Link>
            .
          </p>
        </Card>
      </div>

      {(adminOf.length > 0 || lists.length > 0) && (
        <Card>
          <h2 className="m-0 text-lg">{t('GB y listas')}</h2>
          {adminOf.map((g) => (
            <span key={g.id} className="text-[15px]">
              {t('Administra')} <strong>{g.name}</strong>
            </span>
          ))}
          {lists.map((l) => (
            <span key={l.id} className="text-[15px]">
              {t('{a} en {b}', { a: LIST_NAME[l.kind], b: l.gbName ?? t('todos los GB') })}
            </span>
          ))}
        </Card>
      )}

      <Card>
        <h2 className="m-0 text-lg">{t('Pedidos')}</h2>
        {orders.length === 0 && <p className="m-0 text-ink-muted">{t('Ninguno.')}</p>}
        {orders.map((o) => (
          <Link
            key={o.id}
            to="/staff/gb/$id/pedido/$orderId"
            params={{ id: o.gbId, orderId: o.id }}
            className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2.5 text-[15px] text-ink no-underline last:border-0"
          >
            <span>
              <strong>#{o.number}</strong> · {o.gbName} · {day(o.createdAt)}
            </span>
            <span className="flex items-center gap-2">
              {money(o.totalCents, o.currency)}
              <Badge tone={ORDER_STATUS[o.status].tone}>{ORDER_STATUS[o.status].label}</Badge>
            </span>
          </Link>
        ))}
      </Card>
    </>
  );
}
