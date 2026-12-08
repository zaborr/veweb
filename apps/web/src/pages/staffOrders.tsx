import { CARRIERS, parseCents } from '@veweb/domain';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router';
import { Fragment, useState } from 'react';
import { GbTabs } from '../components/StaffShell';
import { Badge, Button, buttonClass, Card, Field, Notice } from '../components/ui';
import { staffGbQuery } from '../features/gbs/api';
import {
  CHECK_TEXT,
  ORDER_STATUS,
  ordersApi,
  staffOrderQuery,
  staffOrdersQuery,
  staffPaymentsQuery,
  staffSummaryQuery,
  type OrderStatus,
  type Payment,
} from '../features/orders/api';
import { api, errorMessage } from '../lib/api';
import { day, money } from '../lib/format';
import { lang, t } from '../i18n';

/** The tiles on top of a GB's panel: what needs doing first. */
export function SummaryTiles({ gbId, currency }: { gbId: string; currency: string }) {
  const summary = useQuery(staffSummaryQuery(gbId));
  const s = summary.data;
  if (!s) return null;
  const tile = 'flex flex-col gap-1.5 rounded-[var(--radius-card)] p-4 no-underline';
  return (
    <section
      aria-label={t('Necesitan tu atención')}
      className="grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]"
    >
      <Link
        to="/staff/gb/$id/pagos"
        params={{ id: gbId }}
        className={`${tile} border-2 border-warn-line bg-warn-soft text-warn-ink`}
      >
        <strong className="text-[34px]">{s.paymentsToReview}</strong>
        <span className="font-semibold">{t('Pagos por revisar')}</span>
        <span className="text-sm">{t('Revisar ahora →')}</span>
      </Link>
      <Link
        to="/staff/gb/$id/pedidos"
        params={{ id: gbId }}
        search={{ estado: 'paid' }}
        className={`${tile} border-2 border-action bg-action-soft text-action-ink`}
      >
        <strong className="text-[34px]">{s.toShip}</strong>
        <span className="font-semibold">{t('Pedidos para enviar')}</span>
        <span className="text-sm">{t('Preparar envíos →')}</span>
      </Link>
      <div className={`${tile} border border-line bg-surface`}>
        <strong className="text-[34px]">{money(s.paidCents, currency)}</strong>
        <span className="font-semibold text-ink-soft">{t('Cobrado')}</span>
        <span className="text-sm text-ink-muted">
          {t('de {a} pedidos', { a: money(s.orderedCents, currency) })}
        </span>
      </div>
      {s.toRefund > 0 && (
        <Link
          to="/staff/gb/$id/pagos"
          params={{ id: gbId }}
          hash="devoluciones"
          className={`${tile} border-2 border-warn-line bg-warn-soft text-warn-ink`}
        >
          <strong className="text-[34px]">{s.toRefund}</strong>
          <span className="font-semibold">{t('Por devolver')}</span>
          <span className="text-sm">{t('Ver devoluciones →')}</span>
        </Link>
      )}
      <div className={`${tile} border border-line bg-surface`}>
        <strong className="text-[34px]">{s.unpaidOver48h}</strong>
        <span className="font-semibold text-ink-soft">{t('Sin pagar hace +48 h')}</span>
        <span className="text-sm text-ink-muted">{t('Se cancelan solos al pasar el plazo')}</span>
      </div>
    </section>
  );
}

const ordersRoute = getRouteApi('/staff/staff/gb/$id/pedidos');

type Scope = 'todos' | 'por-enviar' | 'enviados';

/** The orders to a spreadsheet: as a file, or copied to paste. */
function ExportCard({ gbId }: { gbId: string }) {
  const [scope, setScope] = useState<Scope>('por-enviar');
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const url = (format: string) =>
    `/api/staff/gbs/${gbId}/export?que=${scope}&formato=${format}&idioma=${lang()}`;
  const copy = async () => {
    setError(null);
    setCopied(null);
    try {
      const res = await fetch(url('tsv'), { credentials: 'same-origin' });
      if (!res.ok) throw new Error(String(res.status));
      const text = await res.text();
      await navigator.clipboard.writeText(text);
      const n = Math.max(0, text.split('\n').length - 1);
      setCopied(n === 1 ? t('1 pedido copiado.') : t('{n} pedidos copiados.', { n }));
    } catch {
      setError(t('No se ha podido copiar. Descarga el archivo.'));
    }
  };
  return (
    <Card>
      <h2 className="m-0 text-lg">{t('Exportar pedidos')}</h2>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="export-scope" className="text-[15px] font-semibold">
          {t('Qué pedidos')}
        </label>
        <select
          id="export-scope"
          className="min-h-12 rounded-[var(--radius-control)] border border-[#9ca3af] bg-surface px-3 text-base"
          value={scope}
          onChange={(e) => setScope(e.target.value as Scope)}
        >
          <option value="por-enviar">{t('Pagados, por enviar')}</option>
          <option value="enviados">{t('Enviados')}</option>
          <option value="todos">{t('Todos menos los cancelados')}</option>
        </select>
      </div>
      {copied && <Notice tone="ok">{copied}</Notice>}
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <a className={buttonClass('primary')} href={url('xlsx')} download>
          {t('Descargar Excel')}
        </a>
        <a className={buttonClass('secondary')} href={url('csv')} download>
          {t('Descargar CSV')}
        </a>
        <Button tone="secondary" onClick={() => void copy()}>
          {t('Copiar para pegar en una hoja')}
        </Button>
      </div>
    </Card>
  );
}

export function StaffOrdersPage() {
  const { id } = ordersRoute.useParams();
  const { estado = '' } = ordersRoute.useSearch();
  const [buscar, setBuscar] = useState('');
  const gb = useQuery(staffGbQuery(id));
  const orders = useQuery(staffOrdersQuery(id, estado, buscar));
  const navigate = ordersRoute.useNavigate();
  const currency = gb.data?.currency ?? 'USD';
  return (
    <>
      <h1 className="m-0 text-[28px] tracking-tight">{gb.data?.name ?? 'GB'}</h1>
      <GbTabs id={id} />
      <div className="flex justify-end">
        <Link to="/staff/gb/$id/pedidos/nuevo" params={{ id }} className={buttonClass('primary')}>
          {t('+ Nuevo pedido')}
        </Link>
      </div>
      <ExportCard gbId={id} />
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field
            label={t('Buscar por número o correo')}
            className="min-w-60 flex-1"
            value={buscar}
            onChange={(e) => setBuscar(e.target.value)}
          />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="estado" className="text-[15px] font-semibold">
              {t('Estado')}
            </label>
            <select
              id="estado"
              className="min-h-13 rounded-[var(--radius-control)] border border-[#9ca3af] bg-surface px-3 text-base"
              value={estado}
              onChange={(e) => void navigate({ search: e.target.value ? { estado: e.target.value } : {} })}
            >
              <option value="">{t('Todos')}</option>
              {(Object.keys(ORDER_STATUS) as OrderStatus[]).map((s) => (
                <option key={s} value={s}>
                  {ORDER_STATUS[s].label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-[15px]">
            <thead>
              <tr className="border-b border-line text-left text-[13px] text-ink-muted">
                <th className="p-3 font-semibold">{t('Pedido')}</th>
                <th className="p-3 font-semibold">{t('Cliente')}</th>
                <th className="p-3 font-semibold">{t('Total')}</th>
                <th className="p-3 font-semibold">{t('Estado')}</th>
                <th className="p-3" />
              </tr>
            </thead>
            <tbody>
              {orders.data?.map((o) => (
                <tr key={o.id} className="border-b border-[#f3f4f6]">
                  <td className="p-3 font-semibold">#{o.number}</td>
                  <td className="p-3 text-ink-soft">{o.email ?? '—'}</td>
                  <td className="p-3 font-semibold">{money(o.totalCents, currency)}</td>
                  <td className="p-3">
                    <Badge tone={ORDER_STATUS[o.status].tone}>{ORDER_STATUS[o.status].label}</Badge>
                  </td>
                  <td className="p-3 text-right">
                    <Link
                      to="/staff/gb/$id/pedido/$orderId"
                      params={{ id, orderId: o.id }}
                      className="font-semibold text-action"
                    >
                      {t('Abrir')}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {orders.data?.length === 0 && (
            <p className="m-0 p-3 text-ink-muted">{t('No hay pedidos con estos filtros.')}</p>
          )}
        </div>
      </Card>
    </>
  );
}

function PaymentReview({
  payment,
  currency,
  onDone,
}: {
  payment: Payment;
  currency: string;
  onDone: () => void;
}) {
  const [mode, setMode] = useState<'idle' | 'partial' | 'reject'>('idle');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const act = useMutation({
    mutationFn: (kind: 'accept' | 'partial' | 'reject' | 'recheck') =>
      kind === 'recheck'
        ? api(`/staff/payments/${payment.id}/recheck`, { body: {} })
        : kind === 'reject'
          ? ordersApi.reject(payment.id, note)
          : ordersApi.accept(payment.id, kind === 'partial' ? (parseCents(amount) ?? undefined) : undefined),
    onSuccess: onDone,
  });
  const check = CHECK_TEXT[payment.check];
  return (
    <div className="flex flex-col gap-3">
      <div
        className={`flex flex-col gap-1 rounded-[12px] border p-3.5 text-[15px] ${check.good ? 'border-ok-line bg-ok-soft text-ok-ink' : 'border-warn-line bg-warn-soft text-warn-ink'}`}
      >
        <strong>{check.text}</strong>
        <span>
          {t('Esperado:')} {money(payment.expectedCents, currency)}
          {payment.receivedUnits
            ? ` ${t('· llegan {a}', { a: (Number(payment.receivedUnits) / 1e6).toFixed(2).replace('.', ',') })}`
            : ''}
          {payment.chain ? ` · ${payment.chain}` : ''}
        </span>
        {payment.reference && (
          <span>
            {t('Referencia del cliente:')} {payment.reference}
          </span>
        )}
        {payment.explorerUrl && (
          <a href={payment.explorerUrl} target="_blank" rel="noreferrer" className="font-semibold">
            {t('Ver la operación en el explorador')}
          </a>
        )}
        {!payment.txHash && payment.kind === 'crypto' && (
          <span>{t('El cliente no encontró el hash: búscalo por importe y hora.')}</span>
        )}
        {payment.kind === 'crypto' &&
          payment.txHash &&
          ['failed', 'short', 'over', 'manual'].includes(payment.check) && (
            <button
              type="button"
              className="min-h-11 self-start font-semibold underline"
              disabled={act.isPending}
              onClick={() => act.mutate('recheck')}
            >
              {t('Comprobar otra vez en la blockchain')}
            </button>
          )}
      </div>
      {act.isError && <Notice tone="danger">{errorMessage(act.error)}</Notice>}
      {mode === 'idle' && (
        <div className="flex flex-wrap gap-2.5">
          <Button
            tone="success"
            busy={act.isPending}
            className="flex-[1_1_200px]"
            onClick={() => act.mutate('accept')}
          >
            {t('Confirmar pago')}
          </Button>
          <Button tone="secondary" className="flex-[1_1_160px]" onClick={() => setMode('partial')}>
            {t('Llegó otra cantidad')}
          </Button>
          <Button tone="danger" className="flex-[1_1_120px]" onClick={() => setMode('reject')}>
            {t('Rechazar')}
          </Button>
        </div>
      )}
      {mode === 'partial' && (
        <div className="flex flex-col gap-2">
          <Field
            label={t('¿Cuánto cuenta como pagado?')}
            help={t('El resto quedará pendiente y el cliente verá que falta por pagar.')}
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <div className="flex gap-2">
            <Button busy={act.isPending} onClick={() => act.mutate('partial')}>
              {t('Guardar')}
            </Button>
            <Button tone="secondary" onClick={() => setMode('idle')}>
              {t('Volver')}
            </Button>
          </div>
        </div>
      )}
      {mode === 'reject' && (
        <div className="flex flex-col gap-2">
          <Field
            label={t('¿Qué falla? (lo verá el cliente)')}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="flex gap-2">
            <Button tone="danger" busy={act.isPending} onClick={() => act.mutate('reject')}>
              {t('Rechazar el pago')}
            </Button>
            <Button tone="secondary" onClick={() => setMode('idle')}>
              {t('Volver')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

const orderRoute = getRouteApi('/staff/staff/gb/$id/pedido/$orderId');

export function StaffOrderPage() {
  const { id, orderId } = orderRoute.useParams();
  const queryClient = useQueryClient();
  const data = useQuery(staffOrderQuery(id, orderId));
  const [tracking, setTracking] = useState('');
  const [carrier, setCarrier] = useState('');
  const [editingTracking, setEditingTracking] = useState(false);
  const fixTracking = useMutation({
    mutationFn: () => ordersApi.setTracking(id, orderId, tracking, carrier),
    onSuccess: async () => {
      setEditingTracking(false);
      await refresh();
    },
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['staff', 'gb', id] });
  const ship = useMutation({
    mutationFn: () => ordersApi.ship(id, orderId, tracking, carrier),
    onSuccess: refresh,
  });
  const cancel = useMutation({
    mutationFn: (reason: string) => ordersApi.staffCancel(id, orderId, reason),
    onSuccess: refresh,
  });
  const askLabel = useMutation({
    mutationFn: () => api(`/staff/gbs/${id}/orders/${orderId}/label-request`, { body: {} }),
    onSuccess: refresh,
  });
  const approve = useMutation({
    mutationFn: () => api(`/staff/gbs/${id}/orders/${orderId}/change/approve`, { body: {} }),
    onSuccess: refresh,
  });
  const reject = useMutation({
    mutationFn: (note: string) => api(`/staff/gbs/${id}/orders/${orderId}/change/reject`, { body: { note } }),
    onSuccess: refresh,
  });
  const navigate = useNavigate();
  const remove = useMutation({
    mutationFn: () => api(`/staff/gbs/${id}/orders/${orderId}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await refresh();
      await navigate({ to: '/staff/gb/$id/pedidos', params: { id } });
    },
  });
  if (data.isError) return <Notice tone="danger">{errorMessage(data.error)}</Notice>;
  if (!data.data) return <p className="m-0 text-ink-muted">{t('Cargando…')}</p>;
  const { order: o, payments } = data.data;
  const open = payments.filter((p) => p.decision === null);
  const address = o.address;
  const addressText = address
    ? [
        address.name,
        address.line1,
        address.line2,
        `${address.postcode} ${address.city}`,
        address.region,
        address.country,
        address.phone,
      ]
        .filter(Boolean)
        .join('\n')
    : '';

  return (
    <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-4">
      <Link to="/staff/gb/$id/pedidos" params={{ id }} className="text-[15px] font-semibold text-action">
        {t('← Volver a pedidos')}
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="m-0 text-[28px]">{t('Pedido #{number}', { number: o.number })}</h1>
        <Badge tone={ORDER_STATUS[o.status].tone}>{ORDER_STATUS[o.status].label}</Badge>
        <span className="text-[15px] text-ink-muted">
          {o.email ?? t('cliente sin correo')} · {day(o.createdAt)}
        </span>
      </div>
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex min-w-0 flex-[999_1_520px] flex-col gap-4">
          <Card>
            <h2 className="m-0 text-lg">{t('1 · Pago')}</h2>
            {open.length === 0 && o.status === 'awaiting_payment' && (
              <p className="m-0 text-ink-muted">{t('El cliente aún no ha avisado de ningún pago.')}</p>
            )}
            {open.map((p) => (
              <PaymentReview key={p.id} payment={p} currency={o.currency} onDone={() => void refresh()} />
            ))}
            {payments
              .filter((p) => p.decision !== null)
              .map((p) => (
                <p key={p.id} className="m-0 text-sm text-ink-muted">
                  {p.decision === 'accepted'
                    ? t('Aceptado: {a}', { a: money(p.acceptedCents ?? 0, o.currency) })
                    : t('Rechazado: {a}', { a: p.note ?? '' })}{' '}
                  · {day(p.createdAt)}
                </p>
              ))}
          </Card>
          {o.extraFields.length > 0 && (
            <Card>
              <h2 className="m-0 text-lg">{t('Unos datos más')}</h2>
              <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[15px]">
                {o.extraFields.map((f) => (
                  <Fragment key={f.label}>
                    <dt className="text-ink-muted">{f.label}</dt>
                    <dd className="m-0 break-words">{f.value || '—'}</dd>
                  </Fragment>
                ))}
              </dl>
            </Card>
          )}
          {o.change && (
            <Card className="border-2 border-warn-line">
              <h2 className="m-0 text-lg">{t('El cliente pide cambiar el pedido')}</h2>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {o.change.items.map((i) => (
                  <li key={i.variantId}>
                    {i.quantity} × {i.productName} · {i.variantName} · {money(i.lineCents, o.currency)}
                  </li>
                ))}
              </ul>
              {o.change.totalCents === null ? (
                <Notice tone="warn">{t('Algún producto ya no está: solo se puede rechazar.')}</Notice>
              ) : (
                <p className="m-0 font-semibold">
                  {t('Total ahora: {a} → nuevo: {b}', {
                    a: money(o.totalCents, o.currency),
                    b: money(o.change.totalCents, o.currency),
                  })}
                </p>
              )}
              {approve.isError && <Notice tone="danger">{errorMessage(approve.error)}</Notice>}
              {reject.isError && <Notice tone="danger">{errorMessage(reject.error)}</Notice>}
              <div className="flex flex-wrap gap-2">
                {o.change.totalCents !== null && (
                  <Button tone="success" busy={approve.isPending} onClick={() => approve.mutate()}>
                    {t('Aprobar el cambio')}
                  </Button>
                )}
                <Button
                  tone="secondary"
                  busy={reject.isPending}
                  onClick={() => {
                    const note = window.prompt(t('¿Por qué no? (lo verá el cliente)'));
                    if (note && note.trim().length >= 3) reject.mutate(note.trim());
                  }}
                >
                  {t('Rechazar el cambio…')}
                </Button>
              </div>
            </Card>
          )}
          <Card className={o.status === 'paid' || o.status === 'shipped' ? '' : 'opacity-80'}>
            <h2 className="m-0 text-lg">{t('2 · Envío')}</h2>
            {o.status !== 'shipped' && o.status !== 'cancelled' && (
              <div className="flex flex-wrap items-center gap-2 text-[15px]">
                {o.hasLabel ? (
                  <a
                    href={`/api/staff/gbs/${id}/orders/${orderId}/label`}
                    className="font-semibold text-action"
                    download
                  >
                    {t('Descargar la etiqueta del cliente')}
                  </a>
                ) : o.labelRequested ? (
                  <span className="text-ink-muted">{t('Esperando la etiqueta del cliente.')}</span>
                ) : (
                  <button
                    type="button"
                    className="min-h-11 font-semibold text-action"
                    disabled={askLabel.isPending}
                    onClick={() => askLabel.mutate()}
                  >
                    {t('Pedir la etiqueta de envío al cliente')}
                  </button>
                )}
                {askLabel.isError && <Notice tone="danger">{errorMessage(askLabel.error)}</Notice>}
              </div>
            )}
            {o.status === 'paid' || (o.status === 'shipped' && editingTracking) ? (
              <>
                <Field
                  label={t('Transportista (opcional)')}
                  list="carriers"
                  value={carrier}
                  onChange={(e) => setCarrier(e.target.value)}
                />
                <datalist id="carriers">
                  {CARRIERS.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
                <Field
                  label={t('Número de seguimiento (opcional)')}
                  value={tracking}
                  onChange={(e) => setTracking(e.target.value)}
                />
                {ship.isError && <Notice tone="danger">{errorMessage(ship.error)}</Notice>}
                {fixTracking.isError && <Notice tone="danger">{errorMessage(fixTracking.error)}</Notice>}
                {o.status === 'paid' ? (
                  <Button busy={ship.isPending} className="self-start" onClick={() => ship.mutate()}>
                    {t('Marcar como enviado')}
                  </Button>
                ) : (
                  <div className="flex gap-2">
                    <Button busy={fixTracking.isPending} onClick={() => fixTracking.mutate()}>
                      {t('Guardar')}
                    </Button>
                    <Button tone="secondary" onClick={() => setEditingTracking(false)}>
                      {t('Volver')}
                    </Button>
                  </div>
                )}
              </>
            ) : o.status === 'shipped' ? (
              <div className="flex flex-col gap-2">
                <p className="m-0 font-semibold text-ok-ink">
                  {t('Enviado{a}.', {
                    a: o.tracking
                      ? ` ${t('· seguimiento {tracking}', { tracking: [o.carrier, o.tracking].filter(Boolean).join(' ') })}`
                      : '',
                  })}
                </p>
                {o.trackingUrl && (
                  <a
                    href={o.trackingUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold text-action"
                  >
                    {t('Seguir el envío')}
                  </a>
                )}
                <button
                  type="button"
                  className="min-h-11 self-start text-[15px] font-semibold text-action"
                  onClick={() => {
                    setCarrier(o.carrier ?? '');
                    setTracking(o.tracking ?? '');
                    setEditingTracking(true);
                  }}
                >
                  {t('Corregir el seguimiento')}
                </button>
              </div>
            ) : (
              <p className="m-0 text-ink-muted">
                {t('Primero confirma el pago. Después podrás marcarlo como enviado aquí.')}
              </p>
            )}
          </Card>
          {o.status === 'awaiting_payment' && (
            <Button
              tone="danger"
              className="self-start"
              busy={cancel.isPending}
              onClick={() => {
                const reason = window.prompt(t('¿Por qué se cancela? (lo verá el cliente)'));
                if (reason && reason.trim().length >= 3) cancel.mutate(reason.trim());
              }}
            >
              {t('Cancelar el pedido…')}
            </Button>
          )}
          {o.status === 'cancelled' && o.paidCents <= o.refundedCents && (
            <>
              {remove.isError && <Notice tone="danger">{errorMessage(remove.error)}</Notice>}
              <Button
                tone="danger"
                busy={remove.isPending}
                onClick={() => {
                  if (window.confirm(t('¿Borrar el pedido #{number} para siempre?', { number: o.number })))
                    remove.mutate();
                }}
              >
                {t('Borrar el pedido…')}
              </Button>
            </>
          )}
        </div>
        <aside className="flex flex-[1_1_300px] flex-col gap-4">
          <Card>
            <h2 className="m-0 text-lg">{t('Productos')}</h2>
            {o.items.map((i, n) => (
              <div key={n} className="flex justify-between gap-3 text-[15px]">
                <span>
                  {i.quantity} × {i.productName} · {i.variantName}
                </span>
                <strong>{money(i.lineCents, o.currency)}</strong>
              </div>
            ))}
            {o.shippingCents > 0 && (
              <div className="flex justify-between text-[15px] text-ink-muted">
                <span>{t('Envío · {zoneName}', { zoneName: o.zoneName })}</span>
                <span>{money(o.shippingCents, o.currency)}</span>
              </div>
            )}
            <div className="flex justify-between border-t border-line pt-2.5 text-lg font-bold">
              <span>{t('Total')}</span>
              <span>{money(o.totalCents, o.currency)}</span>
            </div>
            <div className="flex justify-between text-[15px] text-ink-muted">
              <span>{t('Pagado')}</span>
              <span>{money(o.paidCents, o.currency)}</span>
            </div>
            {o.refundedCents > 0 && (
              <div className="flex justify-between text-[15px] text-ink-muted">
                <span>{t('Devuelto')}</span>
                <span>{money(o.refundedCents, o.currency)}</span>
              </div>
            )}
          </Card>
          {address && (
            <Card>
              <div className="flex items-center justify-between">
                <h2 className="m-0 text-lg">{t('Dirección')}</h2>
                <Button tone="secondary" onClick={() => void navigator.clipboard?.writeText(addressText)}>
                  {t('Copiar')}
                </Button>
              </div>
              <p className="m-0 whitespace-pre-line text-[15px] text-ink-soft">{addressText}</p>
            </Card>
          )}
        </aside>
      </div>
    </div>
  );
}

const paymentsRoute = getRouteApi('/staff/staff/gb/$id/pagos');

interface Refund {
  orderId: string;
  number: number;
  email: string | null;
  reason: 'cancelled' | 'overpaid';
  owedCents: number;
  currency: string;
}

/** Orders with money to give back; marking one tells the customer. */
function RefundsCard({ gbId }: { gbId: string }) {
  const queryClient = useQueryClient();
  const refunds = useQuery({
    queryKey: ['staff', 'gb', gbId, 'refunds'],
    queryFn: () => api<{ refunds: Refund[] }>(`/staff/gbs/${gbId}/refunds`).then((r) => r.refunds),
  });
  const mark = useMutation({
    mutationFn: (orderId: string) => api(`/staff/gbs/${gbId}/orders/${orderId}/refund`, { body: {} }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['staff', 'gb', gbId] }),
  });
  if (!refunds.data || refunds.data.length === 0) return null;
  return (
    <Card>
      <h2 id="devoluciones" className="m-0 text-lg">
        {t('Por devolver')}
      </h2>
      <p className="m-0 text-sm text-ink-muted">
        {t('Envía el dinero por fuera y márcalo aquí: al cliente le llega un aviso.')}
      </p>
      {mark.isError && <Notice tone="danger">{errorMessage(mark.error)}</Notice>}
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {refunds.data.map((r) => (
          <li
            key={r.orderId}
            className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-line p-3"
          >
            <span className="flex min-w-0 flex-col">
              <Link
                to="/staff/gb/$id/pedido/$orderId"
                params={{ id: gbId, orderId: r.orderId }}
                className="font-bold text-ink"
              >
                {t('Pedido #{number}', { number: r.number })}
              </Link>
              <span className="break-all text-sm text-ink-muted">
                {r.email} · {r.reason === 'cancelled' ? t('cancelado después de pagar') : t('pagó de más')}
              </span>
            </span>
            <span className="flex items-center gap-3">
              <strong>{money(r.owedCents, r.currency)}</strong>
              <Button
                tone="secondary"
                busy={mark.isPending && mark.variables === r.orderId}
                onClick={() => {
                  if (
                    window.confirm(
                      t('¿Has devuelto {a} del pedido #{number}?', {
                        a: money(r.owedCents, r.currency),
                        number: r.number,
                      }),
                    )
                  )
                    mark.mutate(r.orderId);
                }}
              >
                {t('Marcar como devuelto')}
              </Button>
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function StaffPaymentsPage() {
  const { id } = paymentsRoute.useParams();
  const gb = useQuery(staffGbQuery(id));
  const payments = useQuery(staffPaymentsQuery(id));
  const queryClient = useQueryClient();
  const currency = gb.data?.currency ?? 'USD';
  return (
    <>
      <h1 className="m-0 text-[28px] tracking-tight">{gb.data?.name ?? 'GB'}</h1>
      <GbTabs id={id} />
      <RefundsCard gbId={id} />
      <h2 className="m-0 text-lg">{t('Pagos por revisar')}</h2>
      {payments.data?.length === 0 && (
        <Notice tone="ok" title={t('Todo al día')}>
          {t('No queda ningún pago por revisar.')}
        </Notice>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        {payments.data?.map((p) => (
          <Card key={p.id}>
            <div className="flex items-baseline justify-between gap-2">
              <Link
                to="/staff/gb/$id/pedido/$orderId"
                params={{ id, orderId: p.orderId }}
                className="text-[17px] font-bold text-ink"
              >
                {t('Pedido #{number}', { number: p.order?.number })}
              </Link>
              <span className="text-sm text-ink-muted">{p.order?.email}</span>
            </div>
            <PaymentReview
              payment={p}
              currency={currency}
              onDone={() => void queryClient.invalidateQueries({ queryKey: ['staff', 'gb', id] })}
            />
          </Card>
        ))}
      </div>
    </>
  );
}

const setupRoute = getRouteApi('/staff/staff/gb/$id/envio-y-pagos');

interface Zone {
  id: string;
  name: string;
  priceCents: number;
  freeFromCents: number | null;
  active: boolean;
}
interface Method {
  id: string;
  kind: 'crypto' | 'manual';
  chain: string | null;
  token: string | null;
  address: string | null;
  name: string | null;
  active: boolean;
}

export function StaffSetupPage() {
  const { id } = setupRoute.useParams();
  const gb = useQuery(staffGbQuery(id));
  const queryClient = useQueryClient();
  const zones = useQuery({
    queryKey: ['staff', 'gb', id, 'zones'],
    queryFn: () => api<{ zones: Zone[] }>(`/staff/gbs/${id}/zones`),
  });
  const methods = useQuery({
    queryKey: ['staff', 'gb', id, 'methods'],
    queryFn: () => api<{ methods: Method[] }>(`/staff/gbs/${id}/methods`),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['staff', 'gb', id] });
  const currency = gb.data?.currency ?? 'USD';

  const [zone, setZone] = useState({ name: '', nameEn: '', price: '', freeFrom: '' });
  const addZone = useMutation({
    mutationFn: () =>
      api(`/staff/gbs/${id}/zones`, {
        body: {
          name: zone.name,
          nameEn: zone.nameEn,
          priceCents: parseCents(zone.price) ?? 0,
          freeFromCents: zone.freeFrom ? parseCents(zone.freeFrom) : null,
        },
      }),
    onSuccess: async () => {
      setZone({ name: '', nameEn: '', price: '', freeFrom: '' });
      await refresh();
    },
  });
  const removeZone = useMutation({
    mutationFn: (zoneId: string) => api(`/staff/gbs/${id}/zones/${zoneId}`, { method: 'DELETE' }),
    onSuccess: refresh,
  });

  const [kind, setKind] = useState<'crypto' | 'manual'>('crypto');
  const [method, setMethod] = useState({
    chain: 'base',
    token: 'USDC',
    address: '',
    name: '',
    instructions: '',
    nameEn: '',
    instructionsEn: '',
  });
  const addMethod = useMutation({
    mutationFn: () =>
      api(`/staff/gbs/${id}/methods`, {
        body:
          kind === 'crypto'
            ? { kind, chain: method.chain, token: method.token, address: method.address }
            : {
                kind,
                name: method.name,
                instructions: method.instructions,
                nameEn: method.nameEn,
                instructionsEn: method.instructionsEn,
              },
      }),
    onSuccess: async () => {
      setMethod({ ...method, address: '', name: '', instructions: '', nameEn: '', instructionsEn: '' });
      await refresh();
    },
  });
  const toggleMethod = useMutation({
    mutationFn: (m: Method) =>
      api(`/staff/gbs/${id}/methods/${m.id}`, { method: 'PATCH', body: { active: !m.active } }),
    onSuccess: refresh,
  });
  const select = 'min-h-12 rounded-[var(--radius-control)] border border-[#9ca3af] bg-surface px-3 text-base';

  return (
    <>
      <h1 className="m-0 text-[28px] tracking-tight">{gb.data?.name ?? 'GB'}</h1>
      <GbTabs id={id} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h2 className="m-0 text-lg">{t('Zonas de envío')}</h2>
          <p className="m-0 text-sm text-ink-muted">{t('Sin zonas, el pedido no pide dirección.')}</p>
          {zones.data?.zones.map((z) => (
            <div key={z.id} className="flex items-center justify-between gap-2 border-b border-line py-2">
              <span>
                <strong>{z.name}</strong> · {money(z.priceCents, currency)}
                {z.freeFromCents !== null &&
                  ` ${t('· gratis desde {a}', { a: money(z.freeFromCents, currency) })}`}
              </span>
              <button
                type="button"
                className="min-h-11 px-2 text-sm font-semibold text-danger"
                onClick={() => removeZone.mutate(z.id)}
              >
                {t('Quitar')}
              </button>
            </div>
          ))}
          <Field
            label={t('Nombre de la zona')}
            placeholder={t('España')}
            value={zone.name}
            onChange={(e) => setZone({ ...zone, name: e.target.value })}
          />
          <Field
            label={t('En inglés (opcional)')}
            placeholder="Spain"
            value={zone.nameEn}
            onChange={(e) => setZone({ ...zone, nameEn: e.target.value })}
          />
          <div className="grid grid-cols-2 gap-3">
            <Field
              label={t('Precio del envío')}
              inputMode="decimal"
              value={zone.price}
              onChange={(e) => setZone({ ...zone, price: e.target.value })}
            />
            <Field
              label={t('Gratis desde (opcional)')}
              inputMode="decimal"
              value={zone.freeFrom}
              onChange={(e) => setZone({ ...zone, freeFrom: e.target.value })}
            />
          </div>
          {addZone.isError && <Notice tone="danger">{errorMessage(addZone.error)}</Notice>}
          <Button tone="secondary" busy={addZone.isPending} onClick={() => addZone.mutate()}>
            {t('Añadir zona')}
          </Button>
        </Card>

        <Card>
          <h2 className="m-0 text-lg">{t('Formas de pago')}</h2>
          <p className="m-0 text-sm text-ink-muted">
            {t('Para cambiar una wallet, añade la nueva y desactiva la antigua.')}
          </p>
          {methods.data?.methods.map((m) => (
            <div key={m.id} className="flex items-center justify-between gap-2 border-b border-line py-2">
              <span className="min-w-0">
                <strong>{m.kind === 'crypto' ? `${m.token} en ${m.chain}` : m.name}</strong>
                {m.address && <code className="block break-all text-xs text-ink-muted">{m.address}</code>}
              </span>
              <Button tone="secondary" onClick={() => toggleMethod.mutate(m)}>
                {m.active ? t('Desactivar') : t('Activar')}
              </Button>
            </div>
          ))}
          <div className="flex gap-2" role="group" aria-label={t('Tipo')}>
            <Button tone={kind === 'crypto' ? 'primary' : 'secondary'} onClick={() => setKind('crypto')}>
              {t('Cripto')}
            </Button>
            <Button tone={kind === 'manual' ? 'primary' : 'secondary'} onClick={() => setKind('manual')}>
              {t('Manual')}
            </Button>
          </div>
          {kind === 'crypto' ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1.5 text-[15px] font-semibold">
                  {t('Red')}
                  <select
                    className={select}
                    value={method.chain}
                    onChange={(e) => setMethod({ ...method, chain: e.target.value })}
                  >
                    <option value="base">{t('Base')}</option>
                    <option value="ethereum">{t('Ethereum')}</option>
                    <option value="solana">{t('Solana')}</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1.5 text-[15px] font-semibold">
                  {t('Moneda')}
                  <select
                    className={select}
                    value={method.token}
                    onChange={(e) => setMethod({ ...method, token: e.target.value })}
                  >
                    <option value="USDC">{t('USDC')}</option>
                    <option value="EURC">{t('EURC')}</option>
                  </select>
                </label>
              </div>
              <Field
                label={t('Dirección de la wallet')}
                value={method.address}
                onChange={(e) => setMethod({ ...method, address: e.target.value })}
              />
            </>
          ) : (
            <>
              <Field
                label={t('Nombre')}
                placeholder={t('Transferencia')}
                value={method.name}
                onChange={(e) => setMethod({ ...method, name: e.target.value })}
              />
              <Field
                label={t('Cómo se paga')}
                value={method.instructions}
                onChange={(e) => setMethod({ ...method, instructions: e.target.value })}
              />
              <Field
                label={t('Nombre en inglés (opcional)')}
                placeholder="Bank transfer"
                value={method.nameEn}
                onChange={(e) => setMethod({ ...method, nameEn: e.target.value })}
              />
              <Field
                label={t('Cómo se paga, en inglés (opcional)')}
                value={method.instructionsEn}
                onChange={(e) => setMethod({ ...method, instructionsEn: e.target.value })}
              />
            </>
          )}
          {addMethod.isError && <Notice tone="danger">{errorMessage(addMethod.error)}</Notice>}
          <Button tone="secondary" busy={addMethod.isPending} onClick={() => addMethod.mutate()}>
            {t('Añadir forma de pago')}
          </Button>
        </Card>
      </div>
    </>
  );
}
