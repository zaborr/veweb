import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { GbTabs } from '../components/StaffShell';
import { Badge, Button, Card, Field, Notice } from '../components/ui';
import { staffGbQuery } from '../features/gbs/api';
import { ORDER_STATUS, type OrderStatus } from '../features/orders/api';
import { api, errorMessage } from '../lib/api';
import { day, money } from '../lib/format';
import { t } from '../i18n';

interface Buyer {
  accountId: string;
  email: string | null;
  username: string | null;
  orders: number;
  units: number;
  totalCents: number;
  paidCents: number;
  dueCents: number;
  cartUnits: number;
}

interface BuyerDetail {
  buyer: { id: string; email: string | null; username: string | null };
  orders: {
    id: string;
    number: number;
    status: OrderStatus;
    totalCents: number;
    paidCents: number;
    createdAt: string;
  }[];
  cart: { product: string; variant: string; quantity: number }[];
  testings: { testingId: string; title: string; amountCents: number; volunteer: boolean }[];
  dueCents: number;
}

const nameOf = (b: { email: string | null; username: string | null }) => b.email ?? b.username ?? '—';

/** The GB's people, one row each, with what they owe. */
export function BuyersPage() {
  const { id } = useParams({ strict: false }) as { id: string };
  const gb = useQuery(staffGbQuery(id));
  const buyers = useQuery({
    queryKey: ['staff', 'gb', id, 'buyers'],
    queryFn: () => api<{ buyers: Buyer[] }>(`/staff/gbs/${id}/buyers`).then((r) => r.buyers),
  });
  const [search, setSearch] = useState('');
  const [owing, setOwing] = useState(false);
  const currency = gb.data?.currency ?? 'USD';
  const q = search.trim().toLowerCase();
  const shown = (buyers.data ?? []).filter(
    (b) => (!q || nameOf(b).toLowerCase().includes(q)) && (!owing || b.dueCents > 0),
  );

  return (
    <>
      <h1 className="m-0 text-[28px] tracking-tight">{gb.data?.name ?? 'GB'}</h1>
      <GbTabs id={id} />
      <Card>
        <Field
          label={t('Buscar por correo o usuario del bot')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <label className="flex items-center gap-3 text-base">
          <input
            type="checkbox"
            className="size-5 accent-[var(--color-action)]"
            checked={owing}
            onChange={(e) => setOwing(e.target.checked)}
          />
          {t('Solo los que deben algo')}
        </label>
        {buyers.isError && <Notice tone="danger">{errorMessage(buyers.error)}</Notice>}
        {buyers.data && (
          <p className="m-0 text-sm text-ink-muted">
            {t('{shown} de {total} compradores', { shown: shown.length, total: buyers.data.length })}
          </p>
        )}
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {shown.map((b) => (
            <li key={b.accountId}>
              <Link
                to="/staff/gb/$id/comprador/$accountId"
                params={{ id, accountId: b.accountId }}
                className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-line p-3 text-ink no-underline"
              >
                <span className="flex min-w-0 flex-col">
                  <strong className="break-all">{nameOf(b)}</strong>
                  <span className="text-sm text-ink-muted">
                    {[
                      b.orders === 1 ? t('1 pedido') : t('{orders} pedidos', { orders: b.orders }),
                      b.units === 1 ? t('1 unidad') : t('{units} unidades', { units: b.units }),
                      b.cartUnits > 0 ? t('{n} en el carrito', { n: b.cartUnits }) : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <span className="flex flex-col items-end">
                  <strong>{money(b.totalCents, currency)}</strong>
                  {b.dueCents > 0 ? (
                    <Badge tone="warn">{t('Debe {a}', { a: money(b.dueCents, currency) })}</Badge>
                  ) : (
                    b.orders > 0 && <Badge tone="ok">{t('Al día')}</Badge>
                  )}
                </span>
              </Link>
            </li>
          ))}
        </ul>
        {buyers.data?.length === 0 && <p className="m-0 text-ink-muted">{t('Nadie todavía.')}</p>}
      </Card>
    </>
  );
}

/** One buyer: orders, cart, testings, and a message just for them. */
export function BuyerPage() {
  const { id, accountId } = useParams({ strict: false }) as { id: string; accountId: string };
  const gb = useQuery(staffGbQuery(id));
  const detail = useQuery({
    queryKey: ['staff', 'gb', id, 'buyer', accountId],
    queryFn: () => api<BuyerDetail>(`/staff/gbs/${id}/buyers/${accountId}`),
  });
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const send = useMutation({
    mutationFn: () => api(`/staff/gbs/${id}/buyers/${accountId}/message`, { body: { title, body } }),
    onSuccess: () => {
      setTitle('');
      setBody('');
    },
  });
  const currency = gb.data?.currency ?? 'USD';
  const d = detail.data;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    send.mutate();
  };

  return (
    <>
      <h1 className="m-0 text-[28px] tracking-tight">{gb.data?.name ?? 'GB'}</h1>
      <GbTabs id={id} />
      <Link to="/staff/gb/$id/compradores" params={{ id }} className="text-[15px] font-semibold text-action">
        {t('← Compradores')}
      </Link>
      {detail.isError && <Notice tone="danger">{errorMessage(detail.error)}</Notice>}
      {d && (
        <>
          <Card>
            <h2 className="m-0 break-all text-lg">{nameOf(d.buyer)}</h2>
            {d.dueCents > 0 && (
              <Notice tone="warn">{t('Debe {a}', { a: money(d.dueCents, currency) })}</Notice>
            )}
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {d.orders.map((o) => (
                <li key={o.id}>
                  <Link
                    to="/staff/gb/$id/pedido/$orderId"
                    params={{ id, orderId: o.id }}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-line p-3 text-ink no-underline"
                  >
                    <span className="flex flex-col">
                      <strong>{t('Pedido #{number}', { number: o.number })}</strong>
                      <span className="text-sm text-ink-muted">{day(o.createdAt)}</span>
                    </span>
                    <span className="flex flex-col items-end gap-1">
                      <strong>{money(o.totalCents, currency)}</strong>
                      <Badge tone={ORDER_STATUS[o.status].tone}>{ORDER_STATUS[o.status].label}</Badge>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            {d.orders.length === 0 && (
              <p className="m-0 text-ink-muted">{t('Todavía no ha hecho ningún pedido.')}</p>
            )}
          </Card>

          {d.cart.length > 0 && (
            <Card>
              <h2 className="m-0 text-lg">{t('En su carrito')}</h2>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {d.cart.map((c, i) => (
                  <li key={i}>
                    {c.quantity} × {c.product} ({c.variant})
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {d.testings.length > 0 && (
            <Card>
              <h2 className="m-0 text-lg">{t('Testings')}</h2>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {d.testings.map((e) => (
                  <li key={e.testingId}>
                    {e.title} · {money(e.amountCents, currency)}
                    {e.volunteer ? t(' · voluntario') : ''}
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card>
            <h2 className="m-0 text-lg">{t('Escribirle')}</h2>
            <p className="m-0 text-sm text-ink-muted">
              {t('Le llega al buzón de la web, y un aviso por correo si los tiene activados.')}
            </p>
            <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
              <Field label={t('Título')} value={title} onChange={(e) => setTitle(e.target.value)} />
              <div className="flex flex-col gap-1.5">
                <label htmlFor="buyer-message" className="text-[15px] font-semibold">
                  {t('Mensaje')}
                </label>
                <textarea
                  id="buyer-message"
                  rows={4}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  className="rounded-[var(--radius-control)] border border-[#9ca3af] bg-surface p-3 text-base"
                />
              </div>
              {send.isError && <Notice tone="danger">{errorMessage(send.error)}</Notice>}
              {send.isSuccess && <Notice tone="ok">{t('Enviado.')}</Notice>}
              <Button type="submit" busy={send.isPending} className="self-start">
                {t('Enviar')}
              </Button>
            </form>
          </Card>
        </>
      )}
    </>
  );
}
