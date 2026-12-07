import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { GbTabs } from '../components/StaffShell';
import { Button, Card, Field, Notice, QuantityStepper } from '../components/ui';
import { staffCatalogQuery, staffGbQuery } from '../features/gbs/api';
import { api, errorMessage } from '../lib/api';
import { money } from '../lib/format';
import { t } from '../i18n';

interface Zone {
  id: string;
  name: string;
  priceCents: number;
  active: boolean;
}

/**
 * An order the organisers make for someone who has an account: the products,
 * and where it ships. The customer is told, pays it as usual and, if it ships,
 * picks the address on the order.
 */
export function NewOrderPage() {
  const { id } = useParams({ strict: false }) as { id: string };
  const gb = useQuery(staffGbQuery(id));
  const catalog = useQuery(staffCatalogQuery(id));
  const zones = useQuery({
    queryKey: ['staff', 'gb', id, 'zones'],
    queryFn: () => api<{ zones: Zone[] }>(`/staff/gbs/${id}/zones`),
  });
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [zoneId, setZoneId] = useState('');
  const currency = gb.data?.currency ?? 'USD';

  const create = useMutation({
    mutationFn: () =>
      api<{ order: { id: string } }>(`/staff/gbs/${id}/orders`, {
        body: {
          email,
          items: Object.entries(quantities)
            .filter(([, quantity]) => quantity > 0)
            .map(([variantId, quantity]) => ({ variantId, quantity })),
          zoneId: zoneId || null,
        },
      }),
    onSuccess: (res) =>
      navigate({ to: '/staff/gb/$id/pedido/$orderId', params: { id, orderId: res.order.id } }),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };
  const activeZones = zones.data?.zones.filter((z) => z.active) ?? [];
  const units = Object.values(quantities).reduce((a, b) => a + b, 0);

  return (
    <>
      <h1 className="m-0 text-[28px] tracking-tight">{gb.data?.name ?? 'GB'}</h1>
      <GbTabs id={id} />
      <Link to="/staff/gb/$id/pedidos" params={{ id }} className="text-[15px] font-semibold text-action">
        {t('← Volver a pedidos')}
      </Link>
      <form className="flex flex-col gap-3.5" onSubmit={submit} noValidate>
        <Card>
          <h2 className="m-0 text-lg">{t('Nuevo pedido')}</h2>
          <p className="m-0 text-sm text-ink-muted">
            {t('Para alguien con cuenta. Le llega un aviso y lo paga como cualquier pedido.')}
          </p>
          <Field
            label={t('Correo del cliente')}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          {activeZones.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="new-order-zone" className="text-[15px] font-semibold">
                {t('Envío')}
              </label>
              <select
                id="new-order-zone"
                className="min-h-12 rounded-[var(--radius-control)] border border-[#9ca3af] bg-surface px-3 text-base"
                value={zoneId}
                onChange={(e) => setZoneId(e.target.value)}
              >
                <option value="">{t('Sin envío (entrega en mano)')}</option>
                {activeZones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.name} · {money(z.priceCents, currency)}
                  </option>
                ))}
              </select>
            </div>
          )}
        </Card>
        <Card>
          <h2 className="m-0 text-lg">{t('Productos')}</h2>
          {catalog.data?.products.map((p) => (
            <div key={p.id} className="flex flex-col gap-2 border-b border-line pb-3 last:border-0">
              <strong>{p.name}</strong>
              {p.variants
                .filter((v) => v.active)
                .map((v) => (
                  <div key={v.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[15px]">
                      {v.name} · {money(v.priceCents, currency)}
                      {v.stock !== null && (
                        <span className="text-ink-muted"> · {t('quedan {n}', { n: v.stock })}</span>
                      )}
                    </span>
                    <QuantityStepper
                      value={quantities[v.id] ?? 0}
                      max={v.stock ?? undefined}
                      label={t('unidades de {name} {b}', { name: p.name, b: v.name })}
                      onChange={(quantity) => setQuantities((q) => ({ ...q, [v.id]: quantity }))}
                    />
                  </div>
                ))}
            </div>
          ))}
        </Card>
        {create.isError && <Notice tone="danger">{errorMessage(create.error)}</Notice>}
        <Button type="submit" big busy={create.isPending} disabled={units === 0 || !email.trim()}>
          {t('Crear el pedido')}
        </Button>
      </form>
    </>
  );
}
