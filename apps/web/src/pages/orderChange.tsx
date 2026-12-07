import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { Button, Card, Notice, QuantityStepper } from '../components/ui';
import { customerCatalogQuery } from '../features/gbs/api';
import { orderQuery } from '../features/orders/api';
import { api, errorMessage } from '../lib/api';
import { money } from '../lib/format';
import { t } from '../i18n';

/**
 * The customer asks to change the products of an order: the same catalogue,
 * with what the order has now. The organisers approve it; then the order
 * waits for the difference, or the extra is returned.
 */
export function OrderChangePage() {
  const { id } = useParams({ strict: false }) as { id: string };
  const order = useQuery(orderQuery(id));
  const slug = order.data?.gbSlug ?? '';
  const catalog = useQuery({ ...customerCatalogQuery(slug), enabled: Boolean(slug) });
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [quantities, setQuantities] = useState<Record<string, number> | null>(null);

  useEffect(() => {
    if (order.data && quantities === null) {
      const now: Record<string, number> = {};
      for (const item of order.data.items) if (item.variantId) now[item.variantId] = item.quantity;
      setQuantities(now);
    }
  }, [order.data, quantities]);

  const send = useMutation({
    mutationFn: () =>
      api(`/orders/${id}/change`, {
        body: {
          items: Object.entries(quantities ?? {})
            .filter(([, quantity]) => quantity > 0)
            .map(([variantId, quantity]) => ({ variantId, quantity })),
        },
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['order', id] });
      await navigate({ to: '/pedidos/$id', params: { id } });
    },
  });

  if (order.isError) return <Notice tone="danger">{errorMessage(order.error)}</Notice>;
  const o = order.data;
  if (!o || !quantities) return <p className="m-0 text-ink-muted">{t('Cargando…')}</p>;

  return (
    <div className="mx-auto flex w-full max-w-[640px] flex-col gap-3.5">
      <Link to="/pedidos/$id" params={{ id }} className="text-[15px] font-semibold text-action">
        {t('← Volver al pedido')}
      </Link>
      <h1 className="m-0 text-2xl">{t('Cambiar el pedido #{number}', { number: o.number })}</h1>
      <Notice tone="info">
        {t(
          'El organizador revisa el cambio. Si sube el total, pagarás la diferencia; si baja, te devolverá lo que sobre.',
        )}
      </Notice>
      {!o.changeable && (
        <Notice tone="warn">{t('Este pedido ya no se puede cambiar. Escribe al organizador.')}</Notice>
      )}
      {catalog.data?.products.map((p) => (
        <Card key={p.id}>
          <strong>{p.name}</strong>
          {p.variants.map((v) => (
            <div key={v.id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[15px]">
                {v.name} · {money(v.priceCents, o.currency)}
              </span>
              <QuantityStepper
                value={quantities[v.id] ?? 0}
                max={
                  v.stock === null
                    ? undefined
                    : v.stock + (o.items.find((i) => i.variantId === v.id)?.quantity ?? 0)
                }
                label={t('unidades de {name} {b}', { name: p.name, b: v.name })}
                onChange={(quantity) => setQuantities({ ...quantities, [v.id]: quantity })}
              />
            </div>
          ))}
        </Card>
      ))}
      {send.isError && <Notice tone="danger">{errorMessage(send.error)}</Notice>}
      <Button big busy={send.isPending} disabled={!o.changeable} onClick={() => send.mutate()}>
        {t('Pedir el cambio')}
      </Button>
    </div>
  );
}
