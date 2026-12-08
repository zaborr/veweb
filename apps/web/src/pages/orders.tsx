import { formatCents } from '@veweb/domain';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router';
import QRCode from 'qrcode';
import { useEffect, useState, type FormEvent } from 'react';
import {
  Badge,
  Button,
  buttonClass,
  Card,
  Field,
  Notice,
  QuantityStepper,
  StepLabel,
} from '../components/ui';
import { useSubmit } from '../features/auth/forms';
import { customerGbQuery } from '../features/gbs/api';
import {
  addressesQuery,
  cartQuery,
  cartsQuery,
  ORDER_STATUS,
  orderQuery,
  ordersApi,
  ordersQuery,
  type Address,
  type AddressInput,
  type Order,
  type PaymentMethodView,
} from '../features/orders/api';
import { api, apiUpload, errorMessage } from '../lib/api';
import { day, money } from '../lib/format';
import { t } from '../i18n';

const back = 'text-[15px] font-semibold text-action';

export function CartsPage() {
  const carts = useQuery(cartsQuery);
  return (
    <>
      <h1 className="m-0 text-[26px] tracking-tight">{t('Carrito')}</h1>
      {carts.data?.length === 0 && (
        <Card>
          <p className="m-0">{t('Tu carrito está vacío. Entra en un GB y añade productos.')}</p>
          <Link to="/" className={buttonClass('primary')}>
            {t('Ver tus GB')}
          </Link>
        </Card>
      )}
      {carts.data?.map((c) => (
        <Link
          key={c.slug}
          to="/gb/$slug/carrito"
          params={{ slug: c.slug }}
          className="flex items-center justify-between gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-4 text-ink no-underline"
        >
          <span className="flex flex-col">
            <strong>{c.name}</strong>
            <span className="text-sm text-ink-muted">
              {c.units === 1 ? t('1 unidad') : t('{units} unidades', { units: c.units })}
            </span>
          </span>
          <span className={buttonClass('primary')}>{t('Revisar')}</span>
        </Link>
      ))}
    </>
  );
}

const emptyAddress: AddressInput = {
  label: t('Casa'),
  name: '',
  line1: '',
  line2: '',
  postcode: '',
  city: '',
  region: '',
  country: t('España'),
  phone: '',
};

export function AddressForm({
  onSaved,
  onCancel,
  initial,
}: {
  onSaved: (id: string) => void;
  onCancel: () => void;
  /** An address to edit; without it, a new one. */
  initial?: Address;
}) {
  const [a, setA] = useState<AddressInput>(() => {
    if (!initial) return emptyAddress;
    return Object.fromEntries(Object.entries(initial).filter(([key]) => key !== 'id')) as AddressInput;
  });
  const { busy, errors, run } = useSubmit();
  const set = (key: keyof AddressInput) => (e: { target: { value: string } }) =>
    setA({ ...a, [key]: e.target.value });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      if (initial) {
        await ordersApi.updateAddress(initial.id, a);
        onSaved(initial.id);
      } else onSaved((await ordersApi.addAddress(a)).id);
    });
  };
  return (
    <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
      {errors.message && <Notice tone="danger">{errors.message}</Notice>}
      <Field
        label={t('Para reconocerla')}
        placeholder={t('Casa, trabajo…')}
        value={a.label}
        onChange={set('label')}
        error={errors.fields.label}
      />
      <Field
        label={t('Nombre y apellidos')}
        autoComplete="name"
        value={a.name}
        onChange={set('name')}
        error={errors.fields.name}
      />
      <Field
        label={t('Calle, número, piso')}
        autoComplete="address-line1"
        value={a.line1}
        onChange={set('line1')}
        error={errors.fields.line1}
      />
      <Field
        label={t('Más datos (opcional)')}
        autoComplete="address-line2"
        value={a.line2}
        onChange={set('line2')}
      />
      <div className="grid grid-cols-2 gap-3">
        <Field
          label={t('Código postal')}
          autoComplete="postal-code"
          value={a.postcode}
          onChange={set('postcode')}
          error={errors.fields.postcode}
        />
        <Field
          label={t('Ciudad')}
          autoComplete="address-level2"
          value={a.city}
          onChange={set('city')}
          error={errors.fields.city}
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field
          label={t('Provincia (opcional)')}
          autoComplete="address-level1"
          value={a.region}
          onChange={set('region')}
        />
        <Field
          label={t('País')}
          autoComplete="country-name"
          value={a.country}
          onChange={set('country')}
          error={errors.fields.country}
        />
      </div>
      <Field
        label={t('Teléfono')}
        type="tel"
        autoComplete="tel"
        value={a.phone}
        onChange={set('phone')}
        error={errors.fields.phone}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" busy={busy}>
          {t('Guardar dirección')}
        </Button>
        <Button tone="secondary" onClick={onCancel}>
          {t('Cancelar')}
        </Button>
      </div>
    </form>
  );
}

const checkoutRoute = getRouteApi('/app/gb/$slug/carrito');

export function CheckoutPage() {
  const { slug } = checkoutRoute.useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const gb = useQuery(customerGbQuery(slug));
  const cart = useQuery(cartQuery(slug));
  const addresses = useQuery(addressesQuery);
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [addressId, setAddressId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [accept, setAccept] = useState(false);
  const { busy, errors, run } = useSubmit();
  const [extra, setExtra] = useState<string[]>([]);
  const setQuantity = useMutation({
    mutationFn: (v: { variantId: string; quantity: number }) =>
      ordersApi.setQuantity(slug, v.variantId, v.quantity),
    onSuccess: (res) => queryClient.setQueryData(cartQuery(slug).queryKey, res.cart),
  });

  const data = cart.data;
  const currency = gb.data?.currency ?? 'USD';
  useEffect(() => {
    if (!zoneId && data?.zones.length === 1) setZoneId(data.zones[0]?.id ?? null);
  }, [data, zoneId]);
  useEffect(() => {
    if (!addressId && addresses.data?.[0]) setAddressId(addresses.data[0].id);
  }, [addresses.data, addressId]);

  if (cart.isError) return <Notice tone="danger">{errorMessage(cart.error)}</Notice>;
  if (!data) return <p className="m-0 text-ink-muted">{t('Cargando…')}</p>;

  const zone = data.zones.find((z) => z.id === zoneId);
  const shipping = zone
    ? zone.freeFromCents !== null && data.itemsCents >= zone.freeFromCents
      ? 0
      : zone.priceCents
    : 0;
  const needsShipping = data.zones.length > 0;
  const testingCents = (data.testingFees ?? []).reduce((sum, f) => sum + f.feeCents, 0);
  const total = data.itemsCents + testingCents + data.orderFeeCents + shipping;

  const submit = () =>
    run(async () => {
      const res = await ordersApi.placeOrder(slug, { zoneId, addressId, acceptTerms: accept, extra });
      await queryClient.invalidateQueries({ queryKey: ['carts'] });
      await queryClient.invalidateQueries({ queryKey: ['cart', slug] });
      await navigate({ to: '/pedidos/$id/pagar', params: { id: res.order.id } });
    });

  return (
    <div className="mx-auto flex w-full max-w-[640px] flex-col gap-3.5">
      <Link to="/gb/$slug" params={{ slug }} className={back}>
        {t('← Seguir comprando')}
      </Link>
      <div className="flex flex-col">
        <h1 className="m-0 text-2xl">{t('Revisa tu pedido')}</h1>
        <span className="text-sm text-ink-muted">
          <StepLabel current={2} total={3} /> {t('· Aún no pagas nada')}
        </span>
      </div>
      {errors.message && <Notice tone="danger">{errors.message}</Notice>}
      {data.unavailable > 0 && (
        <Notice tone="warn">
          {t('Algún producto de tu carrito ya no está disponible y lo hemos quitado.')}
        </Notice>
      )}

      <Card>
        <h2 className="m-0 text-[17px]">{t('Lo que pides')}</h2>
        {data.items.length === 0 && <p className="m-0 text-ink-muted">{t('Tu carrito está vacío.')}</p>}
        {data.items.map((i) => (
          <div
            key={i.variantId}
            className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3 last:border-0"
          >
            <div className="flex flex-col">
              <strong>{i.productName}</strong>
              <span className="text-[15px] text-ink-muted">
                {t('{variantName} · {b} cada una', {
                  variantName: i.variantName,
                  b: money(i.unitPriceCents, currency),
                })}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <QuantityStepper
                value={i.quantity}
                max={i.stock ?? undefined}
                label={t('unidades de {productName}', { productName: i.productName })}
                onChange={(quantity) => setQuantity.mutate({ variantId: i.variantId, quantity })}
              />
              <strong className="min-w-20 text-right">{money(i.lineCents, currency)}</strong>
            </div>
          </div>
        ))}
        {setQuantity.isError && <Notice tone="danger">{errorMessage(setQuantity.error)}</Notice>}
      </Card>

      {needsShipping && (
        <Card>
          <h2 className="m-0 text-[17px]">{t('¿Dónde te lo enviamos?')} </h2>
          {data.zones.length > 1 && (
            <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
              <legend className="mb-1 text-[15px] font-semibold">{t('Zona')}</legend>
              {data.zones.map((z) => (
                <label key={z.id} className="flex min-h-11 items-center gap-3 text-[15px]">
                  <input
                    type="radio"
                    name="zone"
                    className="size-5"
                    checked={zoneId === z.id}
                    onChange={() => setZoneId(z.id)}
                  />
                  {z.name} · {money(z.priceCents, currency)}
                  {z.freeFromCents !== null &&
                    ` ${t('(gratis desde {a})', { a: money(z.freeFromCents, currency) })}`}
                </label>
              ))}
              {errors.fields.zoneId && (
                <p className="m-0 text-sm font-semibold text-danger">{errors.fields.zoneId}</p>
              )}
            </fieldset>
          )}
          {addresses.data?.map((a) => (
            <label
              key={a.id}
              className={`flex items-start gap-3 rounded-[12px] p-3 text-[15px] ${
                addressId === a.id ? 'border-2 border-action bg-action-soft' : 'border border-line'
              }`}
            >
              <input
                type="radio"
                name="address"
                className="mt-0.5 size-5"
                checked={addressId === a.id}
                onChange={() => setAddressId(a.id)}
              />
              <span className="flex flex-col">
                <strong>{a.label}</strong>
                <span className="text-ink-soft">
                  {a.name} · {a.line1} · {a.postcode} {a.city} · {a.phone}
                </span>
              </span>
            </label>
          ))}
          {errors.fields.addressId && (
            <p className="m-0 text-sm font-semibold text-danger">{errors.fields.addressId}</p>
          )}
          {adding ? (
            <AddressForm
              onCancel={() => setAdding(false)}
              onSaved={async (id) => {
                setAdding(false);
                setAddressId(id);
                await queryClient.invalidateQueries({ queryKey: ['addresses'] });
              }}
            />
          ) : (
            <button
              type="button"
              className="min-h-11 self-start text-[15px] font-semibold text-action"
              onClick={() => setAdding(true)}
            >
              + {addresses.data?.length ? t('Usar otra dirección') : t('Añadir la dirección de envío')}
            </button>
          )}
        </Card>
      )}

      <Card>
        <div className="flex justify-between text-[15px]">
          <span>{t('Productos')}</span>
          <span>{money(data.itemsCents, currency)}</span>
        </div>
        {data.testingFees?.map((f) => (
          <div key={f.id} className="flex justify-between text-[15px]">
            <span>{t('Testing: {title}', { title: f.title })}</span>
            <span>{money(f.feeCents, currency)}</span>
          </div>
        ))}
        {data.orderFeeCents > 0 && (
          <div className="flex justify-between text-[15px]">
            <span>{t('Gastos de gestión')}</span>
            <span>{money(data.orderFeeCents, currency)}</span>
          </div>
        )}
        {needsShipping && (
          <div className="flex justify-between text-[15px]">
            <span>{t('Envío')}</span>
            <span>{zone ? money(shipping, currency) : t('Elige zona')}</span>
          </div>
        )}
        <div className="flex justify-between border-t border-line pt-3 text-[22px] font-bold">
          <span>{t('Total')}</span>
          <span>{money(total, currency)}</span>
        </div>
      </Card>

      {data.checkoutFields.length > 0 && (
        <Card>
          <h2 className="m-0 text-[17px]">{t('Unos datos más')}</h2>
          {data.checkoutFields.map((f, i) => (
            <Field
              key={i}
              label={f.required ? f.label : t('{label} (opcional)', { label: f.label })}
              value={extra[i] ?? ''}
              onChange={(e) => {
                const next = [...extra];
                next[i] = e.target.value;
                setExtra(next);
              }}
            />
          ))}
        </Card>
      )}

      {data.terms && !data.terms.accepted && (
        <Card>
          <details>
            <summary className="min-h-11 cursor-pointer font-semibold">
              {t('Leer las condiciones de este GB')}
            </summary>
            <p className="whitespace-pre-line text-[15px] text-ink-soft">{data.terms.text}</p>
          </details>
          <label className="flex items-start gap-3 text-[15px]">
            <input
              type="checkbox"
              className="mt-0.5 size-5"
              checked={accept}
              onChange={(e) => setAccept(e.target.checked)}
            />
            {t('He leído y acepto las condiciones de este GB.')}
          </label>
          {errors.fields.acceptTerms && (
            <p className="m-0 text-sm font-semibold text-danger">{errors.fields.acceptTerms}</p>
          )}
        </Card>
      )}

      <div className="sticky bottom-16 flex flex-col gap-2 border-t border-line bg-surface p-3 md:static md:border-0 md:bg-transparent md:p-0">
        <Button big busy={busy} disabled={data.items.length === 0} onClick={() => void submit()}>
          {t('Confirmar pedido · {a}', { a: money(total, currency) })}
        </Button>
        <span className="text-center text-sm text-ink-muted">
          {t('En el siguiente paso te explicamos cómo pagar.')}
        </span>
      </div>
    </div>
  );
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      aria-label={t('Copiar {label}', { label })}
      className="min-h-11 flex-none rounded-[10px] border border-action bg-surface px-3.5 text-[15px] font-semibold text-action"
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 2000);
        });
      }}
    >
      {done ? t('Copiado') : t('Copiar')}
    </button>
  );
}

const payRoute = getRouteApi('/app/pedidos/$id/pagar');

export function PayPage() {
  const { id } = payRoute.useParams();
  const order = useQuery(orderQuery(id));
  if (order.isError) return <Notice tone="danger">{errorMessage(order.error)}</Notice>;
  if (!order.data) return <p className="m-0 text-ink-muted">{t('Cargando…')}</p>;
  return <PayForm order={order.data} />;
}

function PayForm({ order }: { order: Order }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const methods = order.paymentMethods;
  const [methodId, setMethodId] = useState(methods[0]?.id ?? '');
  const [txHash, setTxHash] = useState('');
  const [reference, setReference] = useState('');
  const [qr, setQr] = useState<string | null>(null);
  const { busy, errors, run } = useSubmit();
  const method = methods.find((m) => m.id === methodId);
  const due = order.totalCents - order.paidCents;
  const amount = formatCents(due);

  useEffect(() => {
    if (method?.kind === 'crypto')
      void QRCode.toDataURL(method.address, { margin: 1, width: 168 }).then(setQr);
    else setQr(null);
  }, [method]);

  if (order.status !== 'awaiting_payment') {
    return (
      <Card>
        <p className="m-0">{t('Este pedido no está pendiente de pago.')}</p>
        <Link to="/pedidos/$id" params={{ id: order.id }} className={buttonClass('primary')}>
          {t('Ver el pedido')}
        </Link>
      </Card>
    );
  }
  if (methods.length === 0) {
    return (
      <Notice tone="warn">{t('Este GB todavía no tiene formas de pago. Escribe al organizador.')}</Notice>
    );
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await ordersApi.pay(order.id, {
        methodId,
        ...(method?.kind === 'crypto' && txHash.trim() ? { txHash } : {}),
        ...(method?.kind === 'manual' && reference.trim() ? { reference } : {}),
      });
      await queryClient.invalidateQueries({ queryKey: ['order', order.id] });
      await queryClient.invalidateQueries({ queryKey: ['orders'] });
      await navigate({ to: '/pedidos/$id', params: { id: order.id } });
    });
  };

  const num = 'grid size-7 flex-none place-items-center rounded-full bg-action text-sm font-bold text-white';
  const label = (m: PaymentMethodView) => (m.kind === 'crypto' ? `${m.token} en ${m.chainName}` : m.name);

  return (
    <form className="mx-auto flex w-full max-w-[640px] flex-col gap-3.5" onSubmit={submit} noValidate>
      <div className="flex flex-col">
        <h1 className="m-0 text-2xl">{t('Paga tu pedido #{number}', { number: order.number })}</h1>
        <span className="text-sm text-ink-muted">
          <StepLabel current={3} total={3} /> {t('· Total {a}', { a: money(due, order.currency) })}
        </span>
      </div>
      {errors.message && <Notice tone="danger">{errors.message}</Notice>}

      <Card>
        <div className="flex items-center gap-2.5">
          <span className={num}>1</span>
          <h2 className="m-0 text-[17px]">{t('¿Cómo vas a pagar?')} </h2>
        </div>
        {methods.map((m) => (
          <label
            key={m.id}
            className={`flex min-h-16 items-center gap-3 rounded-[12px] px-3.5 py-3 ${
              m.id === methodId ? 'border-2 border-action bg-action-soft' : 'border border-line-strong'
            }`}
          >
            <input
              type="radio"
              name="method"
              className="size-5"
              checked={m.id === methodId}
              onChange={() => setMethodId(m.id)}
            />
            <strong>{label(m)}</strong>
          </label>
        ))}
      </Card>

      {method?.kind === 'crypto' && (
        <>
          <Card>
            <div className="flex items-center gap-2.5">
              <span className={num}>2</span>
              <h2 className="m-0 text-[17px]">{t('Envía exactamente esto')}</h2>
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-sm text-ink-muted">{t('Cantidad')}</span>
              <div className="flex items-center justify-between gap-2.5">
                <strong className="text-[26px]">
                  {amount} {method.token}
                </strong>
                <CopyButton value={amount.replace(/\./g, '').replace(',', '.')} label={t('la cantidad')} />
              </div>
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-sm text-ink-muted">
                {t('A esta dirección ({chainName})', { chainName: method.chainName })}
              </span>
              <div className="flex items-center justify-between gap-2.5">
                <code className="break-all rounded-[8px] bg-page px-2.5 py-2 text-sm">{method.address}</code>
                <CopyButton value={method.address} label={t('la dirección')} />
              </div>
            </div>
            {qr && (
              <img
                src={qr}
                alt={t('Código QR de la dirección')}
                width={168}
                height={168}
                className="self-center"
              />
            )}
            <Notice tone="danger">
              {t('Usa solo la red')} <strong>{method.chainName}</strong> {t('y la moneda')}{' '}
              <strong>{method.token}</strong>
              {t('. Si envías por otra red, el dinero se pierde.')}
            </Notice>
          </Card>
          <Card>
            <div className="flex items-center gap-2.5">
              <span className={num}>3</span>
              <h2 className="m-0 text-[17px]">{t('Cuando lo hayas enviado')}</h2>
            </div>
            <Field
              label={t('Pega aquí el código de la operación (hash)')}
              help={t('Lo encuentras en tu wallet, en el detalle del envío.')}
              placeholder={method.chain === 'solana' ? t('Firma de la operación') : '0x…'}
              value={txHash}
              onChange={(e) => setTxHash(e.target.value)}
              error={errors.fields.txHash}
            />
            <Button type="submit" big busy={busy}>
              {t('Ya he pagado')}
            </Button>
            <span className="text-sm text-ink-muted">
              {t('Lo comprobamos y te avisamos. Si no encuentras el código, pulsa igualmente.')}
            </span>
          </Card>
        </>
      )}

      {method?.kind === 'manual' && (
        <Card>
          <div className="flex items-center gap-2.5">
            <span className={num}>2</span>
            <h2 className="m-0 text-[17px]">{t('Cómo pagar · {a}', { a: money(due, order.currency) })}</h2>
          </div>
          <p className="m-0 whitespace-pre-line text-[15px]">{method.instructions}</p>
          <Field
            label={t('¿Algo que nos ayude a encontrar tu pago? (opcional)')}
            help={t('Por ejemplo, el nombre de quien envía o la referencia.')}
            value={reference}
            onChange={(e) => setReference(e.target.value)}
          />
          <Button type="submit" big busy={busy}>
            {t('Ya he pagado')}
          </Button>
        </Card>
      )}
    </form>
  );
}

export function OrdersPage() {
  const orders = useQuery(ordersQuery);
  return (
    <>
      <h1 className="m-0 text-[26px] tracking-tight">{t('Tus pedidos')}</h1>
      {orders.data?.length === 0 && (
        <Card>
          <p className="m-0">{t('Todavía no has hecho ningún pedido.')}</p>
        </Card>
      )}
      {orders.data?.map((o) => (
        <Link
          key={o.id}
          to="/pedidos/$id"
          params={{ id: o.id }}
          className="flex items-center justify-between gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-4 text-ink no-underline"
        >
          <span className="flex flex-col">
            <strong>{t('Pedido #{number}', { number: o.number })}</strong>
            <span className="text-sm text-ink-muted">
              {day(o.createdAt)} · {money(o.totalCents, o.currency)}
            </span>
          </span>
          <Badge tone={ORDER_STATUS[o.status].tone}>{ORDER_STATUS[o.status].label}</Badge>
        </Link>
      ))}
    </>
  );
}

const orderRoute = getRouteApi('/app/pedidos/$id');

const STEPS: { key: string; title: string; sub: string }[] = [
  { key: 'placed', title: t('Pedido hecho'), sub: '' },
  { key: 'reported', title: t('Pago enviado'), sub: t('Lo has avisado tú') },
  { key: 'paid', title: t('Pago confirmado'), sub: t('Lo confirma el organizador') },
  { key: 'shipped', title: t('Enviado'), sub: t('Cuando cierre el GB y llegue el material') },
];

const NOW_TEXT: Record<
  Order['status'],
  { title: string; text: string; tone: 'info' | 'warn' | 'ok' | 'danger' }
> = {
  awaiting_payment: { title: t('Falta el pago'), text: t('Paga tu pedido para que cuente.'), tone: 'warn' },
  payment_review: {
    title: t('Estamos comprobando tu pago'),
    text: t('Te avisaremos cuando esté confirmado.'),
    tone: 'info',
  },
  paid: {
    title: t('Pagado'),
    text: t('Lo enviaremos cuando llegue el material.'),
    tone: 'ok',
  },
  shipped: { title: t('Enviado'), text: t('Tu pedido está de camino.'), tone: 'ok' },
  cancelled: { title: t('Cancelado'), text: t('Este pedido ya no sigue adelante.'), tone: 'danger' },
};

/** The organisers asked for the customer's own shipping label. */
function LabelCard({ orderId, hasLabel }: { orderId: string; hasLabel: boolean }) {
  const queryClient = useQueryClient();
  const upload = useMutation({
    mutationFn: (file: File) => apiUpload(`/orders/${orderId}/label`, file),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['order', orderId] }),
  });
  return (
    <Card>
      <h2 className="m-0 text-[17px]">{t('Tu etiqueta de envío')}</h2>
      <p className="m-0">
        {hasLabel
          ? t('Ya la tenemos. Si te has equivocado, sube otra.')
          : t('El organizador te pide la etiqueta de envío. Súbela en PDF o como foto.')}
      </p>
      {upload.isError && <Notice tone="danger">{errorMessage(upload.error)}</Notice>}
      <label className={buttonClass(hasLabel ? 'secondary' : 'primary')}>
        {upload.isPending ? t('Subiendo…') : hasLabel ? t('Subir otra') : t('Subir la etiqueta')}
        <input
          type="file"
          accept="application/pdf,image/*"
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) upload.mutate(file);
            e.target.value = '';
          }}
        />
      </label>
    </Card>
  );
}

/** The change the customer asked for, waiting for the organisers. */
function ChangeCard({ order: o }: { order: Order }) {
  const queryClient = useQueryClient();
  const withdraw = useMutation({
    mutationFn: () => api(`/orders/${o.id}/change`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['order', o.id] }),
  });
  if (!o.change) return null;
  return (
    <Card>
      <h2 className="m-0 text-[17px]">{t('Has pedido cambiarlo así')}</h2>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {o.change.items.map((i) => (
          <li key={i.variantId}>
            {i.quantity} × {i.productName} · {i.variantName}
          </li>
        ))}
      </ul>
      {o.change.totalCents !== null && (
        <p className="m-0 font-semibold">
          {t('Nuevo total: {a}', { a: money(o.change.totalCents, o.currency) })}
        </p>
      )}
      <p className="m-0 text-sm text-ink-muted">{t('El organizador lo revisará y te avisará.')}</p>
      <Button
        tone="secondary"
        busy={withdraw.isPending}
        className="self-start"
        onClick={() => withdraw.mutate()}
      >
        {t('Retirar el cambio')}
      </Button>
    </Card>
  );
}

/** An order made by the organisers that ships: the customer picks where. */
function OrderAddressCard({ orderId }: { orderId: string }) {
  const queryClient = useQueryClient();
  const saved = useQuery(addressesQuery);
  const [chosen, setChosen] = useState('');
  const set = useMutation({
    mutationFn: (addressId: string) =>
      api(`/orders/${orderId}/address`, { method: 'PUT', body: { addressId } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['order', orderId] }),
  });
  const list = saved.data ?? [];
  return (
    <Card>
      <h2 className="m-0 text-[17px]">{t('¿Dónde te lo enviamos?')}</h2>
      {list.length === 0 ? (
        <p className="m-0">
          {t('Guarda una dirección en')}{' '}
          <Link to="/cuenta" className="font-semibold text-action">
            {t('Mi cuenta')}
          </Link>{' '}
          {t('y vuelve aquí.')}
        </p>
      ) : (
        <>
          <div className="flex flex-col gap-2">
            {list.map((a) => (
              <label key={a.id} className="flex items-start gap-3 rounded-[12px] border border-line p-3">
                <input
                  type="radio"
                  name="order-address"
                  className="mt-1 size-5 accent-[var(--color-action)]"
                  checked={chosen === a.id}
                  onChange={() => setChosen(a.id)}
                />
                <span>
                  <strong>{a.label}</strong> · {a.name}, {a.line1}, {a.postcode} {a.city}
                </span>
              </label>
            ))}
          </div>
          {set.isError && <Notice tone="danger">{errorMessage(set.error)}</Notice>}
          <Button disabled={!chosen} busy={set.isPending} onClick={() => set.mutate(chosen)}>
            {t('Usar esta dirección')}
          </Button>
        </>
      )}
    </Card>
  );
}

export function OrderPage() {
  const { id } = orderRoute.useParams();
  const order = useQuery(orderQuery(id));
  const queryClient = useQueryClient();
  const cancel = useMutation({
    mutationFn: () => ordersApi.cancel(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['order', id] }),
  });
  if (order.isError) return <Notice tone="danger">{errorMessage(order.error)}</Notice>;
  const o = order.data;
  if (!o) return <p className="m-0 text-ink-muted">{t('Cargando…')}</p>;
  const reached = { awaiting_payment: 1, payment_review: 2, paid: 3, shipped: 4, cancelled: 1 }[o.status];
  const now = NOW_TEXT[o.status];

  return (
    <div className="mx-auto flex w-full max-w-[640px] flex-col gap-3.5">
      <Link to="/pedidos" className={back}>
        {t('← Tus pedidos')}
      </Link>
      <h1 className="m-0 text-2xl">{t('Pedido #{number}', { number: o.number })}</h1>
      <Notice tone={now.tone} title={now.title}>
        {o.status === 'cancelled' && o.cancelReason ? o.cancelReason : now.text}
      </Notice>
      {o.needsAddress && <OrderAddressCard orderId={o.id} />}
      {o.labelRequested && o.status !== 'shipped' && o.status !== 'cancelled' && (
        <LabelCard orderId={o.id} hasLabel={o.hasLabel} />
      )}
      {o.change ? (
        <ChangeCard order={o} />
      ) : (
        o.changeable && (
          <Link
            to="/pedidos/$id/cambiar"
            params={{ id: o.id }}
            className="text-[15px] font-semibold text-action"
          >
            {t('Cambiar los productos del pedido →')}
          </Link>
        )
      )}
      {o.status === 'awaiting_payment' && (
        <Link to="/pedidos/$id/pagar" params={{ id: o.id }} className={buttonClass('primary', true)}>
          {t('Pagar {a}', { a: money(o.totalCents - o.paidCents, o.currency) })}
        </Link>
      )}
      {o.status !== 'cancelled' && (
        <Card>
          <h2 className="m-0 text-[17px]">{t('Así va tu pedido')}</h2>
          <ol className="m-0 flex list-none flex-col p-0">
            {STEPS.map((s, i) => {
              const done = i < reached;
              const current = i === reached;
              return (
                <li key={s.key} className="flex gap-3">
                  <div className="flex flex-col items-center">
                    <span
                      className={`grid size-7 place-items-center rounded-full ${
                        done
                          ? 'bg-ok text-white'
                          : current
                            ? 'border-4 border-action bg-surface'
                            : 'border-2 border-line-strong bg-surface'
                      }`}
                      aria-hidden="true"
                    >
                      {done ? '✓' : ''}
                    </span>
                    {i < STEPS.length - 1 && <span className="min-h-6 w-0.5 flex-1 bg-line-strong" />}
                  </div>
                  <div className="flex flex-col pb-4">
                    <strong className={done || current ? 'text-ink' : 'font-medium text-ink-muted'}>
                      {s.title}
                      <span className="sr-only">{done ? t(' (hecho)') : current ? t(' (ahora)') : ''}</span>
                    </strong>
                    <span className="text-sm text-ink-muted">
                      {s.key === 'placed'
                        ? day(o.createdAt)
                        : s.key === 'shipped' && o.tracking
                          ? t('Seguimiento: {tracking}', {
                              tracking: [o.carrier, o.tracking].filter(Boolean).join(' '),
                            })
                          : s.sub}
                      {s.key === 'shipped' && o.trackingUrl && (
                        <>
                          {' · '}
                          <a
                            href={o.trackingUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="font-semibold text-action"
                          >
                            {t('Seguir el envío')}
                          </a>
                        </>
                      )}
                    </span>
                  </div>
                </li>
              );
            })}
          </ol>
        </Card>
      )}
      <Card>
        {o.items.map((i, n) => (
          <div key={n} className="flex justify-between gap-3 text-[15px]">
            <span>
              {i.quantity} × {i.productName} · {i.variantName}
            </span>
            <span>{money(i.lineCents, o.currency)}</span>
          </div>
        ))}
        {o.shippingCents > 0 && (
          <div className="flex justify-between text-[15px] text-ink-muted">
            <span>{t('Envío{a}', { a: o.zoneName ? ` · ${o.zoneName}` : '' })}</span>
            <span>{money(o.shippingCents, o.currency)}</span>
          </div>
        )}
        <div className="flex justify-between border-t border-line pt-3 text-[17px] font-bold">
          <span>{t('Total')}</span>
          <span>{money(o.totalCents, o.currency)}</span>
        </div>
        {o.paidCents > 0 && o.paidCents < o.totalCents && (
          <p className="m-0 text-sm text-ink-muted">
            {t('Pagado hasta ahora:')} {money(o.paidCents, o.currency)}
          </p>
        )}
        {o.refundedCents > 0 && (
          <p className="m-0 text-sm text-ink-muted">
            {t('Te hemos devuelto {a}.', { a: money(o.refundedCents, o.currency) })}
          </p>
        )}
      </Card>
      {o.status === 'awaiting_payment' && (
        <Button
          tone="danger"
          busy={cancel.isPending}
          onClick={() => {
            if (window.confirm(t('¿Cancelar este pedido?'))) cancel.mutate();
          }}
        >
          {t('Cancelar el pedido')}
        </Button>
      )}
    </div>
  );
}
