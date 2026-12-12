import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, Link, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { Badge, buttonClass, Card, Notice, QuantityStepper } from '../components/ui';
import {
  customerCatalogQuery,
  customerGbQuery,
  customerGbsQuery,
  STATUS_LABEL,
  type Product,
  type PublicGb,
  type Tier,
} from '../features/gbs/api';
import { filterCatalog, type CatalogOrder } from '../features/gbs/catalogFilter';
import { cartQuery, ordersApi, ordersQuery } from '../features/orders/api';
import { customerTestingsQuery } from '../features/testings/api';
import { HowItWorksCard } from './howItWorks';
import { errorMessage } from '../lib/api';
import { day, money } from '../lib/format';
import { t } from '../i18n';

function GbCard({ gb }: { gb: PublicGb }) {
  const open = gb.status === 'open';
  return (
    <Link
      to="/gb/$slug"
      params={{ slug: gb.slug }}
      className="flex flex-col gap-2.5 rounded-[var(--radius-card)] border border-line bg-surface p-4 text-ink no-underline"
    >
      <div className="flex items-center justify-between gap-2">
        <strong className="text-lg">{gb.name}</strong>
        <Badge tone={open ? 'ok' : 'neutral'}>{STATUS_LABEL[gb.status]}</Badge>
      </div>
      {gb.closesAt && open && (
        <span className="text-[15px] text-ink-muted">{t('Cierra el {a}', { a: day(gb.closesAt) })}</span>
      )}
      {gb.description && <span className="line-clamp-2 text-[15px] text-ink-muted">{gb.description}</span>}
      {open && (
        <span className="self-start rounded-[var(--radius-control)] bg-action px-4 py-3 font-semibold text-white">
          {t('Ver productos')}
        </span>
      )}
    </Link>
  );
}

/** Orders still to pay, on top of the home page: the easiest thing to forget. */
function UnpaidOrders() {
  const list = useQuery(ordersQuery);
  const unpaid = list.data?.filter((o) => o.status === 'awaiting_payment') ?? [];
  const first = unpaid[0];
  if (!first) return null;
  return (
    <Notice
      tone="warn"
      title={
        unpaid.length === 1
          ? t('Tienes un pedido sin pagar')
          : t('Tienes {length} pedidos sin pagar', { length: unpaid.length })
      }
    >
      <span>{t('Si no se paga a tiempo, se cancela solo.')}</span>
      <Link
        to="/pedidos/$id/pagar"
        params={{ id: first.id }}
        className={`${buttonClass('primary')} self-start`}
      >
        {unpaid.length === 1 ? t('Pagar ahora') : t('Pagar el pedido #{number}', { number: first.number })}
      </Link>
    </Notice>
  );
}

export function HomePage() {
  const gbs = useQuery(customerGbsQuery);
  const open = gbs.data?.filter((g) => g.status === 'open') ?? [];
  const other = gbs.data?.filter((g) => g.status !== 'open') ?? [];
  return (
    <>
      <h1 className="m-0 text-[26px] tracking-tight">{t('Tus GB')}</h1>
      <HowItWorksCard />
      <UnpaidOrders />
      {gbs.isPending && <p className="m-0 text-ink-muted">{t('Cargando…')}</p>}
      {gbs.isError && <Notice tone="danger">{errorMessage(gbs.error)}</Notice>}
      {gbs.data && gbs.data.length === 0 && (
        <Card>
          <p className="m-0">
            {t('Todavía no tienes ningún GB. Cuando alguien te dé acceso, aparecerá aquí.')}
          </p>
        </Card>
      )}
      {open.length > 0 && (
        <section className="flex flex-col gap-3" aria-label={t('Abiertos ahora')}>
          <h2 className="m-0 text-[17px]">{t('Abiertos ahora')}</h2>
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {open.map((gb) => (
              <GbCard key={gb.id} gb={gb} />
            ))}
          </div>
        </section>
      )}
      {other.length > 0 && (
        <section className="flex flex-col gap-3" aria-label={t('Otros')}>
          <h2 className="m-0 text-[17px]">{t('Cerrados')}</h2>
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {other.map((gb) => (
              <GbCard key={gb.id} gb={gb} />
            ))}
          </div>
        </section>
      )}
    </>
  );
}

const catalogRoute = getRouteApi('/app/gb/$slug');

function Placeholder() {
  return (
    <div className="grid size-[72px] flex-none place-items-center rounded-[12px] bg-[#eef2f6] text-[#9ca3af]">
      <svg
        width="28"
        height="28"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        aria-hidden="true"
      >
        <path d="M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 9-5V8M12 13v8" />
      </svg>
    </div>
  );
}

const sameTiers = (a: Tier[], b: Tier[]) =>
  a.length === b.length &&
  a.every(
    (tier, i) => tier.minQuantity === b[i]?.minQuantity && tier.unitPriceCents === b[i]?.unitPriceCents,
  );

/**
 * One product: its price once, the quantity discounts once, and the versions
 * in a selector instead of one block each.
 */
function ProductCard({
  product,
  slug,
  currency,
  open,
  inCart,
  onQuantity,
}: {
  product: Product;
  slug: string;
  currency: string;
  open: boolean;
  inCart: (variantId: string) => number;
  onQuantity: (variantId: string, quantity: number) => void;
}) {
  const variants = product.variants;
  const first = variants.find((v) => inCart(v.id) > 0) ?? variants.find((v) => v.stock !== 0) ?? variants[0];
  const [selectedId, setSelectedId] = useState(first?.id ?? '');
  const selected = variants.find((v) => v.id === selectedId) ?? first;
  if (!selected) return null;

  const prices = variants.map((v) => v.priceCents);
  const onePrice = prices.every((price) => price === prices[0]);
  const shared = variants.every((v) => sameTiers(v.tiers, variants[0]?.tiers ?? []));
  const tiers = shared ? (variants[0]?.tiers ?? []) : selected.tiers;
  const chosen = variants.filter((v) => inCart(v.id) > 0);
  const several = variants.length > 1;

  return (
    <article className="flex flex-col gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-3.5">
      <div className="flex gap-3.5">
        {product.imageUrl ? (
          <img src={product.imageUrl} alt="" className="size-[72px] flex-none rounded-[12px] object-cover" />
        ) : (
          <Placeholder />
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 className="m-0 text-base">
            <Link
              to="/gb/$slug/producto/$productId"
              params={{ slug, productId: product.id }}
              className="text-ink no-underline hover:underline"
            >
              {product.name}
            </Link>
          </h2>
          {product.description && <p className="m-0 text-sm text-ink-muted">{product.description}</p>}
          <span className="text-lg font-bold">
            {onePrice || !several
              ? money(selected.priceCents, currency)
              : t('Desde {price}', { price: money(Math.min(...prices), currency) })}
          </span>
        </div>
      </div>

      {tiers.length > 0 && (
        <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0" aria-label={t('Descuento por cantidad')}>
          {tiers.map((tier) => (
            <li key={tier.minQuantity} className="rounded-full bg-ok-soft px-2.5 py-1 text-[13px] text-ok">
              {t('{n} o más: {price}', { n: tier.minQuantity, price: money(tier.unitPriceCents, currency) })}
            </li>
          ))}
        </ul>
      )}

      {several && (
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold">{t('Versión')}</span>
          <select
            className="min-h-12 rounded-[var(--radius-control)] border border-[#9ca3af] bg-surface px-3 text-base"
            value={selected.id}
            onChange={(e) => setSelectedId(e.target.value)}
          >
            {variants.map((v) => (
              <option key={v.id} value={v.id} disabled={v.stock === 0}>
                {[
                  v.name,
                  onePrice ? null : money(v.priceCents, currency),
                  v.stock === 0 ? t('Agotado') : null,
                  inCart(v.id) > 0 ? `× ${inCart(v.id)}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </option>
            ))}
          </select>
        </label>
      )}

      {selected.stock === 0 ? (
        <span className="text-[13px] font-semibold text-danger">{t('Agotado')}</span>
      ) : (
        open && (
          <QuantityStepper
            value={inCart(selected.id)}
            max={selected.stock ?? undefined}
            label={t('unidades de {name} {b}', { name: product.name, b: selected.name })}
            onChange={(quantity) => onQuantity(selected.id, quantity)}
          />
        )
      )}

      {several && chosen.length > 0 && (
        <p className="m-0 text-sm text-ink-muted">
          {t('En el carrito: {list}', { list: chosen.map((v) => `${v.name} × ${inCart(v.id)}`).join(', ') })}
        </p>
      )}
    </article>
  );
}

/** How far the GB is from its minimum of units. */
function GoalBar({ units, goal }: { units: number; goal: number }) {
  const pct = Math.min(100, Math.round((units / goal) * 100));
  const reached = units >= goal;
  return (
    <div className="flex flex-col gap-1.5 rounded-[12px] border border-line bg-surface p-3">
      <div className="flex justify-between text-[15px]">
        <strong>{reached ? t('Mínimo alcanzado') : t('Mínimo para que salga')}</strong>
        <span>{t('{units} de {goal} unidades', { units, goal })}</span>
      </div>
      <div
        className="h-2.5 overflow-hidden rounded-full bg-line"
        role="progressbar"
        aria-valuenow={units}
        aria-valuemin={0}
        aria-valuemax={goal}
      >
        <div
          className={`h-full rounded-full ${reached ? 'bg-ok' : 'bg-action'}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

/** One product on its own: a big photo, its versions and its lab testings. */
export function ProductPage() {
  const { slug, productId } = useParams({ strict: false }) as { slug: string; productId: string };
  const gb = useQuery(customerGbQuery(slug));
  const catalog = useQuery(customerCatalogQuery(slug));
  const cart = useQuery(cartQuery(slug));
  const testings = useQuery(customerTestingsQuery(slug));
  const queryClient = useQueryClient();
  const setQuantity = useMutation({
    mutationFn: (v: { variantId: string; quantity: number }) =>
      ordersApi.setQuantity(slug, v.variantId, v.quantity),
    onSuccess: async (res) => {
      queryClient.setQueryData(cartQuery(slug).queryKey, res.cart);
      await queryClient.invalidateQueries({ queryKey: ['carts'] });
    },
  });
  if (gb.isError) return <Notice tone="danger">{errorMessage(gb.error)}</Notice>;
  const product = catalog.data?.products.find((p) => p.id === productId);
  if (!gb.data || !catalog.data) return <p className="m-0 text-ink-muted">{t('Cargando…')}</p>;
  if (!product) return <Notice tone="danger">{t('Este producto no existe.')}</Notice>;
  const mine = (testings.data ?? []).filter((x) => x.productId === product.id);
  const inCart = (variantId: string) =>
    cart.data?.items.find((i) => i.variantId === variantId)?.quantity ?? 0;
  return (
    <div className="mx-auto flex w-full max-w-[640px] flex-col gap-3.5">
      <Link to="/gb/$slug" params={{ slug }} className="text-[15px] font-semibold text-action">
        {t('← {name}', { name: gb.data.name })}
      </Link>
      {product.imageUrl && (
        <img
          src={product.imageUrl}
          alt=""
          className="aspect-square w-full rounded-[var(--radius-card)] object-cover"
        />
      )}
      <ProductCard
        product={product}
        slug={slug}
        currency={gb.data.currency}
        open={gb.data.status === 'open'}
        inCart={inCart}
        onQuantity={(variantId, quantity) => setQuantity.mutate({ variantId, quantity })}
      />
      {mine.length > 0 && (
        <Card>
          <h2 className="m-0 text-lg">{t('Testings de laboratorio')}</h2>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {mine.map((x) => (
              <li key={x.id} className="flex flex-col gap-0.5 rounded-[12px] border border-line p-3">
                <strong>{x.title}</strong>
                <span className="text-sm text-ink-muted">
                  {x.labName} ·{' '}
                  {x.status === 'reported'
                    ? t('Informe listo')
                    : x.status === 'closed'
                      ? t('Cerrado')
                      : t('En el bote: {a}', { a: money(x.potCents, gb.data!.currency) })}
                </span>
              </li>
            ))}
          </ul>
          <Link to="/gb/$slug/testings" params={{ slug }} className="font-semibold text-action">
            {t('Ver los testings →')}
          </Link>
        </Card>
      )}
    </div>
  );
}

export function CatalogPage() {
  const { slug } = catalogRoute.useParams();
  const gb = useQuery(customerGbQuery(slug));
  const catalog = useQuery(customerCatalogQuery(slug));
  const cart = useQuery(cartQuery(slug));
  const queryClient = useQueryClient();
  const setQuantity = useMutation({
    mutationFn: (v: { variantId: string; quantity: number }) =>
      ordersApi.setQuantity(slug, v.variantId, v.quantity),
    onSuccess: async (res) => {
      queryClient.setQueryData(cartQuery(slug).queryKey, res.cart);
      await queryClient.invalidateQueries({ queryKey: ['carts'] });
    },
  });
  const [category, setCategory] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [order, setOrder] = useState<CatalogOrder>('gb');
  const inCart = (variantId: string) =>
    cart.data?.items.find((i) => i.variantId === variantId)?.quantity ?? 0;

  if (gb.isError) return <Notice tone="danger">{errorMessage(gb.error)}</Notice>;
  if (!gb.data) return <p className="m-0 text-ink-muted">{t('Cargando…')}</p>;
  const currency = gb.data.currency;
  const allProducts = catalog.data?.products ?? [];
  const products = filterCatalog(allProducts, { category, search, order });

  return (
    <>
      <div className="flex flex-col gap-1">
        <Link to="/" className="text-[15px] font-semibold text-action">
          {t('← Tus GB')}
        </Link>
        <h1 className="m-0 text-[26px] tracking-tight">{gb.data.name}</h1>
        <span className="text-[15px] font-semibold text-ok">
          {STATUS_LABEL[gb.data.status]}
          {gb.data.closesAt && gb.data.status === 'open'
            ? ` ${t('· cierra el {a}', { a: day(gb.data.closesAt) })}`
            : ''}
        </span>
        {gb.data.description && <p className="m-0 text-ink-muted">{gb.data.description}</p>}
        {gb.data.minUnits && typeof gb.data.units === 'number' && (
          <GoalBar units={gb.data.units} goal={gb.data.minUnits} />
        )}
        <Link to="/gb/$slug/testings" params={{ slug }} className="text-[15px] font-semibold text-action">
          {t('Testings de laboratorio →')}
        </Link>
      </div>

      {(catalog.data?.categories.length ?? 0) > 0 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label={t('Categorías')}>
          {[{ id: null, name: t('Todo') }, ...(catalog.data?.categories ?? [])].map((c) => (
            <button
              key={c.id ?? 'all'}
              type="button"
              aria-pressed={category === c.id}
              onClick={() => setCategory(c.id)}
              className={`min-h-11 flex-none rounded-full border px-4 text-[15px] ${
                category === c.id
                  ? 'border-ink bg-ink font-semibold text-white'
                  : 'border-line-strong bg-surface'
              }`}
            >
              {c.name}
            </button>
          ))}
        </div>
      )}

      {allProducts.length > 1 && (
        <div className="flex flex-wrap gap-2">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('Buscar producto')}
            aria-label={t('Buscar producto')}
            className="min-h-12 min-w-0 flex-1 basis-56 rounded-[var(--radius-control)] border border-[#9ca3af] bg-surface px-3.5 text-base"
          />
          <select
            value={order}
            onChange={(e) => setOrder(e.target.value as CatalogOrder)}
            aria-label={t('Ordenar por')}
            className="min-h-12 rounded-[var(--radius-control)] border border-[#9ca3af] bg-surface px-3 text-base"
          >
            <option value="gb">{t('Orden del GB')}</option>
            <option value="name">{t('De la A a la Z')}</option>
            <option value="price">{t('Más baratos primero')}</option>
          </select>
        </div>
      )}

      {catalog.isPending && <p className="m-0 text-ink-muted">{t('Cargando productos…')}</p>}
      {catalog.data && products.length === 0 && (
        <Card>
          <p className="m-0">
            {search.trim()
              ? t('Ningún producto coincide con «{a}».', { a: search.trim() })
              : t('Aún no hay productos aquí.')}
          </p>
        </Card>
      )}
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {products.map((p) => (
          <ProductCard
            key={p.id}
            product={p}
            slug={slug}
            currency={currency}
            open={gb.data?.status === 'open'}
            inCart={inCart}
            onQuantity={(variantId, quantity) => setQuantity.mutate({ variantId, quantity })}
          />
        ))}
      </div>
      {setQuantity.isError && <Notice tone="danger">{errorMessage(setQuantity.error)}</Notice>}
      {cart.data && cart.data.units > 0 && (
        <div className="sticky bottom-16 z-10 md:bottom-4">
          <Link
            to="/gb/$slug/carrito"
            params={{ slug }}
            className={`${buttonClass('primary', true)} w-full justify-between shadow-lg`}
          >
            <span>
              {t('Ver carrito · {a}', {
                a: cart.data.units === 1 ? t('1 unidad') : t('{units} unidades', { units: cart.data.units }),
              })}
            </span>
            <span>{money(cart.data.itemsCents, currency)}</span>
          </Link>
        </div>
      )}
    </>
  );
}
