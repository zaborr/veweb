import { parseCents, formatCents } from '@veweb/domain';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, Link, useNavigate, useParams } from '@tanstack/react-router';
import { useState, type FormEvent, type ReactNode } from 'react';
import { GbTabs } from '../components/StaffShell';
import { Sortable } from '../components/Sortable';
import { GbAdmins } from '../components/Team';
import { Badge, Button, buttonClass, Card, Field, Notice } from '../components/ui';
import { useSubmit } from '../features/auth/forms';
import { meQuery } from '../features/auth/session';
import {
  adminApi,
  LIST_LABEL,
  staffApi,
  staffCatalogQuery,
  staffGbQuery,
  staffGbsQuery,
  staffListQuery,
  STATUS_LABEL,
  type AccessKind,
  type Product,
  type ProductInput,
  type StaffGb,
} from '../features/gbs/api';
import { api, errorMessage } from '../lib/api';
import { SummaryTiles } from './staffOrders';
import { day, money } from '../lib/format';
import { t } from '../i18n';

export function StaffHomePage() {
  const gbs = useQuery(staffGbsQuery);
  const me = useQuery(meQuery);
  const queryClient = useQueryClient();
  const [sorting, setSorting] = useState(false);
  const reorder = useMutation({
    mutationFn: (ids: string[]) => staffApi.orderGbs(ids),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['staff'] }),
  });
  const superadmin = me.data?.account?.isSuperadmin ?? false;
  const creator = superadmin || (me.data?.account?.isOrganizer ?? false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const navigate = useNavigate();
  const create = useMutation({
    mutationFn: () => adminApi.createGb(newName),
    onSuccess: async (res) => {
      setNewName('');
      setCreating(false);
      await queryClient.invalidateQueries({ queryKey: ['staff'] });
      await navigate({ to: '/staff/gb/$id', params: { id: res.gb.id } });
    },
  });
  const card = (gb: StaffGb) => (
    <>
      <div className="flex items-center justify-between gap-2">
        <strong className="text-lg">{gb.name}</strong>
        <Badge tone={gb.status === 'open' ? 'ok' : 'neutral'}>{STATUS_LABEL[gb.status]}</Badge>
      </div>
      <span className="text-sm text-ink-muted">{t('/gb/{slug}', { slug: gb.slug })}</span>
    </>
  );
  const cardClass =
    'flex h-full flex-col gap-2 rounded-[var(--radius-card)] border border-line bg-surface p-4 text-ink no-underline';
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="m-0 text-[28px] tracking-tight">{t('Mis GB')}</h1>
        <div className="flex gap-2">
          {superadmin && (gbs.data?.length ?? 0) > 1 && (
            <Button tone="secondary" onClick={() => setSorting((on) => !on)}>
              {sorting ? t('Hecho') : t('Ordenar')}
            </Button>
          )}
          {creator && !sorting && !creating && (
            <Button onClick={() => setCreating(true)}>{t('+ Crear un GB')}</Button>
          )}
        </div>
      </div>
      {creating && (
        <Card>
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (newName.trim()) create.mutate();
            }}
          >
            <Field
              label={t('Nombre del GB')}
              help={t('Se crea como borrador: nadie lo ve hasta que lo abráis.')}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              autoFocus
            />
            {create.isError && <Notice tone="danger">{errorMessage(create.error)}</Notice>}
            <div className="flex gap-2">
              <Button type="submit" busy={create.isPending}>
                {t('Crear GB')}
              </Button>
              <Button tone="secondary" onClick={() => setCreating(false)}>
                {t('Cancelar')}
              </Button>
            </div>
          </form>
        </Card>
      )}
      {gbs.isError && <Notice tone="danger">{errorMessage(gbs.error)}</Notice>}
      {reorder.isError && <Notice tone="danger">{errorMessage(reorder.error)}</Notice>}
      {gbs.data?.length === 0 && (
        <Card>
          <p className="m-0">{t('Todavía no administras ningún GB. Un superadmin te lo asignará.')}</p>
        </Card>
      )}
      {sorting && gbs.data ? (
        <>
          <p className="m-0 text-sm text-ink-muted">{t('Los clientes ven los GB en este orden.')}</p>
          <Sortable
            className="grid gap-3 md:grid-cols-2"
            items={gbs.data}
            getId={(gb) => gb.id}
            getName={(gb) => gb.name}
            render={(gb) => <div className={cardClass}>{card(gb)}</div>}
            onReorder={(ids) => reorder.mutate(ids)}
          />
        </>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {gbs.data?.map((gb) => (
            <Link key={gb.id} to="/staff/gb/$id" params={{ id: gb.id }} className={cardClass}>
              {card(gb)}
            </Link>
          ))}
        </div>
      )}
    </>
  );
}

/**
 * The GB of the page. Not strict: the GB's pages are siblings, not children,
 * of its summary route, and asking that route for its params from another
 * page fails ("Invariant failed").
 */
function useStaffGb() {
  const { id } = useParams({ strict: false }) as { id: string };
  return { id, gb: useQuery(staffGbQuery(id)) };
}

const STATUS_ACTIONS: Record<
  StaffGb['status'],
  { action: 'open' | 'close' | 'finish'; label: string; help: string }[]
> = {
  draft: [
    { action: 'open', label: t('Abrir el GB'), help: t('Los clientes con acceso podrán verlo y comprar.') },
  ],
  open: [
    {
      action: 'close',
      label: t('Cerrar el GB…'),
      help: t('No se aceptan más pedidos; los pagos y envíos siguen.'),
    },
  ],
  closed: [
    { action: 'open', label: t('Reabrir'), help: t('Vuelve a aceptar pedidos.') },
    { action: 'finish', label: t('Marcar como terminado'), help: t('Cuando todo está enviado.') },
  ],
  finished: [],
};

/** Before closing: what is left unpaid, who has a cart, and the minimum. */
function ClosePreview({
  gbId,
  currency,
  busy,
  onClose,
  onCancel,
}: {
  gbId: string;
  currency: string;
  busy: boolean;
  onClose: () => void;
  onCancel: () => void;
}) {
  const preview = useQuery({
    queryKey: ['staff', 'gb', gbId, 'close-preview'],
    queryFn: () =>
      api<{
        unpaidOrders: number;
        unpaidCents: number;
        cartsWithItems: number;
        units: number;
        minUnits: number | null;
      }>(`/staff/gbs/${gbId}/close-preview`),
  });
  const p = preview.data;
  return (
    <div className="flex flex-col gap-3 rounded-[12px] border border-warn-line bg-warn-soft p-4 text-warn-ink">
      <strong>{t('¿Cerrar el GB? No se aceptarán más pedidos.')}</strong>
      {p && (
        <ul className="m-0 flex flex-col gap-1 pl-5">
          <li>
            {t('Pedidos sin pagar: {n} ({a})', { n: p.unpaidOrders, a: money(p.unpaidCents, currency) })}
          </li>
          <li>{t('Personas con algo en el carrito: {n}', { n: p.cartsWithItems })}</li>
          {p.minUnits !== null && (
            <li>{t('Unidades: {units} de {goal} mínimas', { units: p.units, goal: p.minUnits })}</li>
          )}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <Button busy={busy} onClick={onClose}>
          {t('Cerrar ahora')}
        </Button>
        <Button tone="secondary" onClick={onCancel}>
          {t('Volver')}
        </Button>
      </div>
    </div>
  );
}

export function StaffGbPage() {
  const { id, gb } = useStaffGb();
  const queryClient = useQueryClient();
  const status = useMutation({
    mutationFn: (action: 'open' | 'close' | 'finish') => staffApi.setStatus(id, action),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['staff'] }),
  });
  const [closing, setClosing] = useState(false);

  if (gb.isError) return <Notice tone="danger">{errorMessage(gb.error)}</Notice>;
  if (!gb.data) return <p className="m-0 text-ink-muted">{t('Cargando…')}</p>;
  const data = gb.data;

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="m-0 text-[28px] tracking-tight">{data.name}</h1>
        <Badge tone={data.status === 'open' ? 'ok' : 'neutral'}>{STATUS_LABEL[data.status]}</Badge>
      </div>
      <GbTabs id={id} />
      <SummaryTiles gbId={id} currency={data.currency} />
      <Card>
        <h2 className="m-0 text-lg">{t('Estado')}</h2>
        {status.isError && <Notice tone="danger">{errorMessage(status.error)}</Notice>}
        <div className="flex flex-wrap gap-3">
          {STATUS_ACTIONS[data.status].map((a) => (
            <div key={a.action} className="flex flex-col gap-1">
              <Button
                tone={a.action === 'open' ? 'primary' : 'secondary'}
                busy={status.isPending}
                onClick={() => {
                  if (a.action === 'close') {
                    setClosing(true);
                    return;
                  }
                  status.mutate(a.action);
                }}
              >
                {a.label}
              </Button>
              <span className="text-sm text-ink-muted">{a.help}</span>
            </div>
          ))}
          {data.status === 'finished' && <p className="m-0 text-ink-muted">{t('Este GB está terminado.')}</p>}
        </div>
        {closing && data.status === 'open' && (
          <ClosePreview
            gbId={id}
            currency={data.currency}
            busy={status.isPending}
            onClose={() => status.mutate('close', { onSuccess: () => setClosing(false) })}
            onCancel={() => setClosing(false)}
          />
        )}
      </Card>
      <SettingsForm gb={data} />
      <TeamCard gbId={data.id} />
      <DuplicateCard gbId={data.id} name={data.name} />
      <DeleteCard gbId={data.id} name={data.name} />
    </>
  );
}

/** Deleting a GB where no order went ahead, typing its name to be sure. */
function DeleteCard({ gbId, name }: { gbId: string; name: string }) {
  const me = useQuery(meQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const remove = useMutation({
    mutationFn: () => api(`/staff/gbs/${gbId}`, { method: 'DELETE', body: { confirm: typed } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['staff'] });
      await navigate({ to: '/staff' });
    },
  });
  const account = me.data?.account;
  if (!account?.isSuperadmin && !account?.isOrganizer) return null;
  return (
    <Card>
      <h2 className="m-0 text-lg">{t('Borrar este GB')}</h2>
      <p className="m-0 text-sm text-ink-muted">
        {t(
          'Se borran su catálogo, ajustes, formas de pago y testings. Solo si no tiene pedidos; si los tiene, márcalo como terminado.',
        )}
      </p>
      {open ? (
        <>
          <Field
            label={t('Escribe «{name}» para confirmar', { name })}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
          {remove.isError && <Notice tone="danger">{errorMessage(remove.error)}</Notice>}
          <div className="flex gap-2">
            <Button
              tone="danger"
              disabled={typed.trim() !== name}
              busy={remove.isPending}
              onClick={() => remove.mutate()}
            >
              {t('Borrar para siempre')}
            </Button>
            <Button tone="secondary" onClick={() => setOpen(false)}>
              {t('Volver')}
            </Button>
          </div>
        </>
      ) : (
        <Button tone="secondary" className="self-start" onClick={() => setOpen(true)}>
          {t('Borrar el GB…')}
        </Button>
      )}
    </Card>
  );
}

/** A new GB like this one, for the next round. */
function DuplicateCard({ gbId, name }: { gbId: string; name: string }) {
  const me = useQuery(meQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [newName, setNewName] = useState('');
  const duplicate = useMutation({
    mutationFn: () => api<{ gb: StaffGb }>(`/staff/gbs/${gbId}/duplicate`, { body: { name: newName } }),
    onSuccess: async (res) => {
      setNewName('');
      await queryClient.invalidateQueries({ queryKey: ['staff'] });
      await navigate({ to: '/staff/gb/$id', params: { id: res.gb.id } });
    },
  });
  const account = me.data?.account;
  if (!account?.isSuperadmin && !account?.isOrganizer) return null;
  return (
    <Card>
      <h2 className="m-0 text-lg">{t('Duplicar este GB')}</h2>
      <p className="m-0 text-sm text-ink-muted">
        {t(
          'Un GB nuevo con los ajustes, condiciones, envíos, formas de pago, catálogo, equipo y listas de este. Sin pedidos ni testings. Se crea como borrador.',
        )}
      </p>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (newName.trim()) duplicate.mutate();
        }}
      >
        <div className="min-w-[220px] flex-1">
          <Field
            label={t('Nombre del GB nuevo')}
            placeholder={name}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
        </div>
        <Button type="submit" tone="secondary" busy={duplicate.isPending}>
          {t('Duplicar')}
        </Button>
      </form>
      {duplicate.isError && <Notice tone="danger">{errorMessage(duplicate.error)}</Notice>}
    </Card>
  );
}

/** Who runs the GB; superadmins and organisers change it. */
function TeamCard({ gbId }: { gbId: string }) {
  const me = useQuery(meQuery);
  const account = me.data?.account;
  return (
    <Card>
      <h2 className="m-0 text-lg">{t('Equipo')}</h2>
      <GbAdmins gbId={gbId} canEdit={Boolean(account?.isSuperadmin || account?.isOrganizer)} />
    </Card>
  );
}

function SettingsForm({ gb }: { gb: StaffGb }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    name: gb.name,
    description: gb.description,
    nameEn: gb.nameEn ?? '',
    descriptionEn: gb.descriptionEn ?? '',
    termsEn: gb.termsEn ?? '',
    visibility: gb.visibility,
    privateMode: gb.privateMode,
    closesAt: gb.closesAt ? gb.closesAt.slice(0, 10) : '',
    minUnits: gb.minUnits ? String(gb.minUnits) : '',
    terms: gb.terms,
    autoCancelHours: String(gb.autoCancelHours),
    orderFee: gb.orderFeeCents ? formatCents(gb.orderFeeCents) : '',
    checkoutFields: gb.checkoutFields ?? [],
  });
  const [saved, setSaved] = useState(false);
  const { busy, errors, run } = useSubmit();
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => {
    setSaved(false);
    setForm((f) => ({ ...f, [key]: value }));
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await staffApi.updateGb(gb.id, {
        name: form.name,
        description: form.description,
        nameEn: form.nameEn,
        descriptionEn: form.descriptionEn,
        termsEn: form.termsEn,
        visibility: form.visibility,
        privateMode: form.privateMode,
        closesAt: form.closesAt ? new Date(`${form.closesAt}T23:59:00`).toISOString() : null,
        minUnits: form.minUnits ? Number(form.minUnits) : null,
        terms: form.terms,
        autoCancelHours: Number(form.autoCancelHours) || 72,
        orderFeeCents: form.orderFee.trim() ? (parseCents(form.orderFee) ?? -1) : 0,
        checkoutFields: form.checkoutFields.filter((f) => f.label.trim()),
      });
      await queryClient.invalidateQueries({ queryKey: ['staff'] });
      setSaved(true);
    });
  };

  return (
    <Card>
      <h2 className="m-0 text-lg">{t('Ajustes')}</h2>
      <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
        {errors.message && <Notice tone="danger">{errors.message}</Notice>}
        {saved && <Notice tone="ok">{t('Cambios guardados.')}</Notice>}
        <Field
          label={t('Nombre')}
          value={form.name}
          onChange={(e) => set('name', e.target.value)}
          error={errors.fields.name}
        />
        <Field
          label={t('Descripción (opcional)')}
          help={t('Una o dos frases que verán los clientes.')}
          value={form.description}
          onChange={(e) => set('description', e.target.value)}
          error={errors.fields.description}
        />
        <div className="flex flex-col gap-1.5">
          <label htmlFor="visibility" className="text-[15px] font-semibold">
            {t('Quién lo ve')}
          </label>
          <select
            id="visibility"
            value={form.visibility}
            onChange={(e) => set('visibility', e.target.value as StaffGb['visibility'])}
            className="min-h-12 rounded-[var(--radius-control)] border border-[#9ca3af] bg-surface px-3 text-base"
          >
            <option value="visible">{t('Todos los clientes con cuenta')}</option>
            <option value="vip">{t('Solo el club VIP')}</option>
            <option value="hidden">{t('Nadie (oculto)')}</option>
          </select>
        </div>
        <label className="flex items-center gap-3 text-base font-semibold">
          <input
            type="checkbox"
            className="size-5 accent-[var(--color-action)]"
            checked={form.privateMode}
            onChange={(e) => set('privateMode', e.target.checked)}
          />
          {t('Modo privado: solo los de la lista de miembros')}
        </label>
        <div className="grid gap-4 md:grid-cols-3">
          <Field
            label={t('Cierra el (opcional)')}
            type="date"
            value={form.closesAt}
            onChange={(e) => set('closesAt', e.target.value)}
            error={errors.fields.closesAt}
          />
          <Field
            label={t('Mínimo de unidades (opcional)')}
            inputMode="numeric"
            value={form.minUnits}
            onChange={(e) => set('minUnits', e.target.value.replace(/\D/g, ''))}
            error={errors.fields.minUnits}
          />
          <Field
            label={t('Cancelar impagados tras (horas)')}
            inputMode="numeric"
            value={form.autoCancelHours}
            onChange={(e) => set('autoCancelHours', e.target.value.replace(/\D/g, ''))}
            error={errors.fields.autoCancelHours}
          />
          <Field
            label={t('Gastos de gestión por pedido (opcional)')}
            inputMode="decimal"
            placeholder="0,00"
            value={form.orderFee}
            onChange={(e) => set('orderFee', e.target.value)}
            error={errors.fields.orderFeeCents}
          />
        </div>
        <div className="flex flex-col gap-2">
          <span className="text-[15px] font-semibold">{t('Preguntas al hacer el pedido (opcional)')}</span>
          <p className="m-0 text-sm text-ink-muted">
            {t('Por ejemplo, tu usuario en un foro. Las respuestas salen en el pedido y en la exportación.')}
          </p>
          {form.checkoutFields.map((f, i) => (
            <div key={i} className="flex flex-wrap items-end gap-2">
              <div className="min-w-[200px] flex-1">
                <Field
                  label={t('Pregunta {n}', { n: i + 1 })}
                  value={f.label}
                  onChange={(e) =>
                    set(
                      'checkoutFields',
                      form.checkoutFields.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)),
                    )
                  }
                />
              </div>
              <label className="flex min-h-12 items-center gap-2 text-[15px]">
                <input
                  type="checkbox"
                  className="size-5"
                  checked={f.required}
                  onChange={(e) =>
                    set(
                      'checkoutFields',
                      form.checkoutFields.map((x, j) => (j === i ? { ...x, required: e.target.checked } : x)),
                    )
                  }
                />
                {t('Obligatoria')}
              </label>
              <button
                type="button"
                className="min-h-12 px-2 text-sm font-semibold text-danger"
                onClick={() =>
                  set(
                    'checkoutFields',
                    form.checkoutFields.filter((_, j) => j !== i),
                  )
                }
              >
                {t('Quitar')}
              </button>
            </div>
          ))}
          {form.checkoutFields.length < 5 && (
            <button
              type="button"
              className="min-h-11 self-start text-[15px] font-semibold text-action"
              onClick={() => set('checkoutFields', [...form.checkoutFields, { label: '', required: false }])}
            >
              {t('+ Añadir pregunta')}
            </button>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="terms" className="text-[15px] font-semibold">
            {t('Condiciones del GB')}
          </label>
          <p className="m-0 text-sm text-ink-muted">
            {t(
              'El cliente las acepta antes de su primer pedido. Si las cambias, las tendrá que aceptar de nuevo.',
            )}
          </p>
          <textarea
            id="terms"
            rows={6}
            value={form.terms}
            onChange={(e) => set('terms', e.target.value)}
            className="rounded-[var(--radius-control)] border border-[#9ca3af] bg-surface p-3 text-base"
          />
        </div>
        <EnglishVersion open={Boolean(gb.nameEn || gb.descriptionEn || gb.termsEn)}>
          <Field
            label={t('Nombre en inglés')}
            value={form.nameEn}
            onChange={(e) => set('nameEn', e.target.value)}
            error={errors.fields.nameEn}
          />
          <Field
            label={t('Descripción en inglés')}
            value={form.descriptionEn}
            onChange={(e) => set('descriptionEn', e.target.value)}
            error={errors.fields.descriptionEn}
          />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="terms-en" className="text-[15px] font-semibold">
              {t('Condiciones en inglés')}
            </label>
            <textarea
              id="terms-en"
              rows={6}
              value={form.termsEn}
              onChange={(e) => set('termsEn', e.target.value)}
              className="rounded-[var(--radius-control)] border border-[#9ca3af] bg-surface p-3 text-base"
            />
          </div>
        </EnglishVersion>
        <Button type="submit" busy={busy} className="self-start">
          {t('Guardar cambios')}
        </Button>
      </form>
    </Card>
  );
}

/**
 * The English version of an organiser's texts, folded away: whoever uses the
 * web in English, Italian or Portuguese sees it; empty, they see the Spanish.
 */
function EnglishVersion({ open, children }: { open: boolean; children: ReactNode }) {
  // Opens by itself only if there is already an English text; then it is the person's call.
  const [isOpen, setOpen] = useState(open);
  return (
    <details
      open={isOpen}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      className="rounded-[12px] border border-line p-3"
    >
      <summary className="min-h-11 cursor-pointer content-center text-[15px] font-semibold">
        {t('Versión en inglés (opcional)')}
      </summary>
      <p className="mt-1 mb-3 text-sm text-ink-muted">
        {t(
          'La ve quien usa la web en inglés, italiano o portugués. Lo que dejes vacío se muestra en español.',
        )}
      </p>
      <div className="flex flex-col gap-3.5">{children}</div>
    </details>
  );
}

export function StaffProductsPage() {
  const { id, gb } = useStaffGb();
  const catalog = useQuery(staffCatalogQuery(id));
  const queryClient = useQueryClient();
  const [category, setCategory] = useState('');
  const [categoryEn, setCategoryEn] = useState('');
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['staff', 'gb', id, 'catalog'] });
  const addCategory = useMutation({
    mutationFn: () => staffApi.addCategory(id, category, categoryEn),
    onSuccess: async () => {
      setCategory('');
      setCategoryEn('');
      await refresh();
    },
  });
  const removeCategory = useMutation({
    mutationFn: (categoryId: string) => staffApi.deleteCategory(id, categoryId),
    onSuccess: refresh,
  });
  const orderProducts = useMutation({
    mutationFn: (ids: string[]) => staffApi.orderProducts(id, ids),
    onSettled: refresh,
  });
  const orderCategories = useMutation({
    mutationFn: (ids: string[]) => staffApi.orderCategories(id, ids),
    onSettled: refresh,
  });
  const [sortingProducts, setSortingProducts] = useState(false);
  const [sortingCategories, setSortingCategories] = useState(false);
  const currency = gb.data?.currency ?? 'USD';
  const productCard = (p: Product) => (
    <>
      <span className="flex flex-col gap-1">
        <strong>{p.name}</strong>
        <span className="text-sm text-ink-muted">
          {p.variants
            .filter((v) => v.active)
            .map((v) => `${v.name} · ${money(v.priceCents, currency)}`)
            .join('  ·  ')}
        </span>
      </span>
      {!p.visible && <Badge>{t('Oculto')}</Badge>}
    </>
  );
  const productClass =
    'flex h-full items-center justify-between gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-4 text-ink no-underline';

  return (
    <>
      <h1 className="m-0 text-[28px] tracking-tight">{gb.data?.name ?? 'GB'}</h1>
      <GbTabs id={id} />
      <div className="flex flex-wrap items-start gap-5">
        <section className="flex min-w-0 flex-[999_1_480px] flex-col gap-3" aria-label={t('Productos')}>
          <div className="flex items-center justify-between gap-3">
            <h2 className="m-0 text-lg">{t('Productos')}</h2>
            <div className="flex gap-2">
              {(catalog.data?.products.length ?? 0) > 1 && (
                <Button tone="secondary" onClick={() => setSortingProducts((on) => !on)}>
                  {sortingProducts ? t('Hecho') : t('Ordenar')}
                </Button>
              )}
              {!sortingProducts && (
                <Link
                  to="/staff/gb/$id/producto/$productId"
                  params={{ id, productId: 'nuevo' }}
                  className={buttonClass('primary')}
                >
                  {t('+ Nuevo producto')}
                </Link>
              )}
            </div>
          </div>
          {catalog.data?.products.length === 0 && (
            <Card>
              <p className="m-0">{t('Aún no hay productos. Crea el primero.')}</p>
            </Card>
          )}
          {orderProducts.isError && <Notice tone="danger">{errorMessage(orderProducts.error)}</Notice>}
          {sortingProducts && catalog.data ? (
            <Sortable
              className="flex flex-col gap-3"
              items={catalog.data.products}
              getId={(p) => p.id}
              getName={(p) => p.name}
              render={(p) => <div className={productClass}>{productCard(p)}</div>}
              onReorder={(ids) => orderProducts.mutate(ids)}
            />
          ) : (
            catalog.data?.products.map((p) => (
              <Link
                key={p.id}
                to="/staff/gb/$id/producto/$productId"
                params={{ id, productId: p.id }}
                className={productClass}
              >
                {productCard(p)}
              </Link>
            ))
          )}
        </section>
        <Card className="flex-[1_1_280px]">
          <div className="flex items-center justify-between gap-3">
            <h2 className="m-0 text-lg">{t('Categorías')}</h2>
            {(catalog.data?.categories.length ?? 0) > 1 && (
              <Button tone="secondary" onClick={() => setSortingCategories((on) => !on)}>
                {sortingCategories ? t('Hecho') : t('Ordenar')}
              </Button>
            )}
          </div>
          {sortingCategories && catalog.data ? (
            <Sortable
              className="flex flex-col gap-2"
              items={catalog.data.categories}
              getId={(c) => c.id}
              getName={(c) => c.name}
              render={(c) => (
                <span className="flex min-h-11 items-center rounded-[12px] border border-line px-3">
                  {c.name}
                </span>
              )}
              onReorder={(ids) => orderCategories.mutate(ids)}
            />
          ) : (
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {catalog.data?.categories.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-2">
                  <span>
                    {c.name}
                    {c.nameEn && <span className="text-ink-muted"> · {c.nameEn}</span>}
                  </span>
                  <button
                    type="button"
                    className="min-h-11 px-2 text-sm font-semibold text-danger"
                    onClick={() => {
                      if (
                        window.confirm(
                          t('¿Quitar la categoría «{name}»? Sus productos se quedan sin categoría.', {
                            name: c.name,
                          }),
                        )
                      )
                        removeCategory.mutate(c.id);
                    }}
                  >
                    {t('Quitar')}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (category.trim()) addCategory.mutate();
            }}
          >
            <Field
              label={t('Nueva categoría')}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            />
            <Field
              label={t('En inglés (opcional)')}
              value={categoryEn}
              onChange={(e) => setCategoryEn(e.target.value)}
            />
            {addCategory.isError && <Notice tone="danger">{errorMessage(addCategory.error)}</Notice>}
            <Button type="submit" tone="secondary" busy={addCategory.isPending}>
              {t('Añadir categoría')}
            </Button>
          </form>
        </Card>
      </div>
      <CatalogTools gbId={id} onDone={refresh} />
    </>
  );
}

interface ImportReport {
  products: number;
  variants: number;
  newCategories: string[];
  skipped: string[];
  errors: { line: number; message: string }[];
}

/** The catalogue in and out of a spreadsheet, and products from another GB. */
function CatalogTools({ gbId, onDone }: { gbId: string; onDone: () => Promise<unknown> }) {
  const gbs = useQuery(staffGbsQuery);
  const [csv, setCsv] = useState<string | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [from, setFrom] = useState('');
  const check = useMutation({
    mutationFn: (text: string) =>
      api<{ report: ImportReport }>(`/staff/gbs/${gbId}/catalog/import`, {
        body: { csv: text, write: false },
      }),
    onSuccess: (res) => setReport(res.report),
  });
  const write = useMutation({
    mutationFn: () => api(`/staff/gbs/${gbId}/catalog/import`, { body: { csv, write: true } }),
    onSuccess: async () => {
      setCsv(null);
      setReport(null);
      await onDone();
    },
  });
  const copy = useMutation({
    mutationFn: () =>
      api<{ copied: number }>(`/staff/gbs/${gbId}/catalog/copy`, { body: { fromGbId: from } }),
    onSuccess: onDone,
  });
  const others = (gbs.data ?? []).filter((g) => g.id !== gbId);
  return (
    <div className="flex flex-wrap gap-3.5">
      <Card className="flex-[1_1_320px]">
        <h2 className="m-0 text-lg">{t('Hoja de cálculo')}</h2>
        <p className="m-0 text-sm text-ink-muted">
          {t(
            'Descarga el catálogo, añade filas en Excel o Google Sheets y súbelo: se añaden los productos nuevos.',
          )}
        </p>
        <a className={buttonClass('secondary')} href={`/api/staff/gbs/${gbId}/catalog.csv`} download>
          {t('Descargar el catálogo (CSV)')}
        </a>
        <label className={buttonClass('secondary')}>
          {check.isPending ? t('Comprobando…') : t('Subir un CSV')}
          <input
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              const text = await file.text();
              setCsv(text);
              check.mutate(text);
            }}
          />
        </label>
        {check.isError && <Notice tone="danger">{errorMessage(check.error)}</Notice>}
        {report && (
          <div className="flex flex-col gap-2">
            {report.errors.length > 0 ? (
              <Notice tone="danger">
                <ul className="m-0 pl-5">
                  {report.errors.slice(0, 10).map((e) => (
                    <li key={e.line}>{t('Línea {line}: {message}', { line: e.line, message: e.message })}</li>
                  ))}
                </ul>
              </Notice>
            ) : (
              <Notice tone="info">
                {t('Se añadirán {products} productos con {variants} versiones.', {
                  products: report.products,
                  variants: report.variants,
                })}
                {report.newCategories.length > 0 &&
                  ` ${t('Categorías nuevas: {list}.', { list: report.newCategories.join(', ') })}`}
                {report.skipped.length > 0 &&
                  ` ${t('Ya existen y se dejan como están: {list}.', { list: report.skipped.join(', ') })}`}
              </Notice>
            )}
            {write.isError && <Notice tone="danger">{errorMessage(write.error)}</Notice>}
            {report.errors.length === 0 && report.products > 0 && (
              <Button busy={write.isPending} className="self-start" onClick={() => write.mutate()}>
                {t('Importar')}
              </Button>
            )}
          </div>
        )}
      </Card>
      {others.length > 0 && (
        <Card className="flex-[1_1_320px]">
          <h2 className="m-0 text-lg">{t('Copiar productos de otro GB')}</h2>
          <p className="m-0 text-sm text-ink-muted">
            {t('Con sus versiones, precios, descuentos y foto. El stock no se copia.')}
          </p>
          <select
            aria-label={t('GB de origen')}
            className="min-h-12 rounded-[var(--radius-control)] border border-[#9ca3af] bg-surface px-3 text-base"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          >
            <option value="">{t('Elige un GB')}</option>
            {others.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          {copy.isError && <Notice tone="danger">{errorMessage(copy.error)}</Notice>}
          {copy.isSuccess && (
            <Notice tone="ok">{t('Copiados {n} productos.', { n: copy.data.copied })}</Notice>
          )}
          <Button
            tone="secondary"
            className="self-start"
            disabled={!from}
            busy={copy.isPending}
            onClick={() => copy.mutate()}
          >
            {t('Copiar todos sus productos')}
          </Button>
        </Card>
      )}
    </div>
  );
}

const productRoute = getRouteApi('/staff/staff/gb/$id/producto/$productId');

interface VariantForm {
  id?: string;
  name: string;
  price: string;
  stock: string;
  tiers: { min: string; price: string }[];
}

function toForm(product: Product | undefined): {
  base: Omit<ProductInput, 'variants'>;
  variants: VariantForm[];
} {
  return {
    base: {
      name: product?.name ?? '',
      description: product?.description ?? '',
      nameEn: product?.nameEn ?? '',
      descriptionEn: product?.descriptionEn ?? '',
      categoryId: product?.categoryId ?? null,
      imageFileId: product?.imageFileId ?? null,
      visible: product?.visible ?? true,
    },
    variants: product?.variants
      .filter((v) => v.active)
      .map((v) => ({
        id: v.id,
        name: v.name,
        price: formatCents(v.priceCents),
        stock: v.stock === null ? '' : String(v.stock),
        tiers: v.tiers.map((tier) => ({
          min: String(tier.minQuantity),
          price: formatCents(tier.unitPriceCents),
        })),
      })) ?? [{ name: '', price: '', stock: '', tiers: [] }],
  };
}

export function ProductEditorPage() {
  const { id, productId } = productRoute.useParams();
  const isNew = productId === 'nuevo';
  const catalog = useQuery(staffCatalogQuery(id));
  const product = catalog.data?.products.find((p) => p.id === productId);
  if (!catalog.data) return <p className="m-0 text-ink-muted">{t('Cargando…')}</p>;
  if (!isNew && !product) return <Notice tone="danger">{t('Este producto no existe.')}</Notice>;
  return <ProductEditor key={productId} gbId={id} product={product} categories={catalog.data.categories} />;
}

function ProductEditor({
  gbId,
  product,
  categories,
}: {
  gbId: string;
  product: Product | undefined;
  categories: { id: string; name: string }[];
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const initial = toForm(product);
  const [base, setBase] = useState(initial.base);
  const [variants, setVariants] = useState<VariantForm[]>(initial.variants);
  const [imageUrl, setImageUrl] = useState(product?.imageUrl ?? null);
  const { busy, errors, run } = useSubmit();
  const [uploadError, setUploadError] = useState<string | null>(null);

  const editVariant = (i: number, patch: Partial<VariantForm>) =>
    setVariants((vs) => vs.map((v, j) => (j === i ? { ...v, ...patch } : v)));

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setUploadError(null);
    try {
      const res = await staffApi.uploadImage(gbId, file);
      setBase((b) => ({ ...b, imageFileId: res.id }));
      setImageUrl(res.url);
    } catch (error) {
      setUploadError(errorMessage(error));
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const body: ProductInput = {
        ...base,
        variants: variants.map((v) => ({
          ...(v.id ? { id: v.id } : {}),
          name: v.name,
          priceCents: parseCents(v.price) ?? 0,
          stock: v.stock === '' ? null : Number(v.stock),
          tiers: v.tiers
            .filter((tier) => tier.min !== '' || tier.price !== '')
            .map((item) => ({ minQuantity: Number(item.min), unitPriceCents: parseCents(item.price) ?? 0 })),
        })),
      };
      if (product) await staffApi.updateProduct(gbId, product.id, body);
      else await staffApi.createProduct(gbId, body);
      await queryClient.invalidateQueries({ queryKey: ['staff', 'gb', gbId, 'catalog'] });
      await navigate({ to: '/staff/gb/$id/productos', params: { id: gbId } });
    });
  };

  const remove = async () => {
    if (
      !product ||
      !window.confirm(
        t('¿Borrar «{name}»? Para que no se vea sin borrarlo, desmarca «Visible».', { name: product.name }),
      )
    )
      return;
    await staffApi.deleteProduct(gbId, product.id);
    await queryClient.invalidateQueries({ queryKey: ['staff', 'gb', gbId, 'catalog'] });
    await navigate({ to: '/staff/gb/$id/productos', params: { id: gbId } });
  };

  const input =
    'min-h-12 w-full rounded-[var(--radius-control)] border border-[#9ca3af] bg-surface px-3 text-base';

  return (
    <form className="mx-auto flex w-full max-w-[880px] flex-col gap-5" onSubmit={submit} noValidate>
      <Link
        to="/staff/gb/$id/productos"
        params={{ id: gbId }}
        className="text-[15px] font-semibold text-action"
      >
        {t('← Volver a productos')}
      </Link>
      <h1 className="m-0 text-[28px] tracking-tight">
        {product ? t('Editar producto') : t('Nuevo producto')}
      </h1>
      {errors.message && <Notice tone="danger">{errors.message}</Notice>}

      <Card>
        <h2 className="m-0 text-lg">{t('Lo básico')}</h2>
        <div className="flex flex-wrap gap-4">
          <label className="flex size-40 flex-none cursor-pointer flex-col items-center justify-center gap-1.5 overflow-hidden rounded-[14px] border-2 border-dashed border-[#9ca3af] text-center text-sm text-ink-soft">
            {imageUrl ? <img src={imageUrl} alt="" className="size-full object-cover" /> : t('Subir foto')}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              onChange={(e) => void upload(e.target.files?.[0])}
            />
          </label>
          <div className="flex flex-[1_1_320px] flex-col gap-3.5">
            {uploadError && <Notice tone="danger">{uploadError}</Notice>}
            <Field
              label={t('Nombre')}
              value={base.name}
              onChange={(e) => setBase({ ...base, name: e.target.value })}
              error={errors.fields.name}
            />
            <div className="flex flex-col gap-1.5">
              <label htmlFor="category" className="text-[15px] font-semibold">
                {t('Categoría')}
              </label>
              <select
                id="category"
                className={input}
                value={base.categoryId ?? ''}
                onChange={(e) => setBase({ ...base, categoryId: e.target.value || null })}
              >
                <option value="">{t('Sin categoría')}</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <Field
              label={t('Descripción corta (opcional)')}
              value={base.description}
              onChange={(e) => setBase({ ...base, description: e.target.value })}
            />
            <EnglishVersion open={Boolean(base.nameEn || base.descriptionEn)}>
              <Field
                label={t('Nombre en inglés')}
                value={base.nameEn}
                onChange={(e) => setBase({ ...base, nameEn: e.target.value })}
                error={errors.fields.nameEn}
              />
              <Field
                label={t('Descripción en inglés')}
                value={base.descriptionEn}
                onChange={(e) => setBase({ ...base, descriptionEn: e.target.value })}
              />
            </EnglishVersion>
          </div>
        </div>
      </Card>

      <Card>
        <h2 className="m-0 text-lg">{t('Versiones y precios')}</h2>
        <p className="m-0 text-sm text-ink-muted">
          {t('Si el producto solo tiene una versión, deja una fila. Stock vacío: sin límite.')}
        </p>
        {errors.fields.variants && <Notice tone="danger">{errors.fields.variants}</Notice>}
        {variants.map((v, i) => (
          <fieldset key={i} className="m-0 flex flex-col gap-3 rounded-[12px] border border-line p-3">
            <legend className="px-1 text-sm font-semibold text-ink-muted">
              {t('Versión {a}', { a: i + 1 })}
            </legend>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-[2fr_1fr_1fr_auto] md:items-end">
              <Field
                label={t('Versión')}
                placeholder={t('Ej.: 10 mg · vial')}
                value={v.name}
                onChange={(e) => editVariant(i, { name: e.target.value })}
                error={errors.fields[`variants.${i}.name`]}
              />
              <Field
                label={t('Precio')}
                inputMode="decimal"
                placeholder="45,00"
                value={v.price}
                onChange={(e) => editVariant(i, { price: e.target.value })}
                error={errors.fields[`variants.${i}.priceCents`]}
              />
              <Field
                label={t('Stock')}
                inputMode="numeric"
                placeholder={t('Sin límite')}
                value={v.stock}
                onChange={(e) => editVariant(i, { stock: e.target.value.replace(/\D/g, '') })}
              />
              <Button
                tone="danger"
                aria-label={t('Quitar la versión {a}', { a: i + 1 })}
                disabled={variants.length === 1}
                onClick={() => setVariants((vs) => vs.filter((_, j) => j !== i))}
              >
                ×
              </Button>
            </div>
            <div className="flex flex-col gap-2">
              <span className="text-sm font-semibold">{t('Descuento por cantidad (opcional)')}</span>
              {v.tiers.map((tier, k) => (
                <div key={k} className="flex flex-wrap items-center gap-2 text-base">
                  <span>{t('Desde')}</span>
                  <input
                    aria-label={t('Unidades mínimas')}
                    inputMode="numeric"
                    className={`${input} !w-20`}
                    value={tier.min}
                    onChange={(e) =>
                      editVariant(i, {
                        tiers: v.tiers.map((x, n) =>
                          n === k ? { ...x, min: e.target.value.replace(/\D/g, '') } : x,
                        ),
                      })
                    }
                  />
                  <span>{t('unidades, cada una a')}</span>
                  <input
                    aria-label={t('Precio por unidad')}
                    inputMode="decimal"
                    className={`${input} !w-28`}
                    value={tier.price}
                    onChange={(e) =>
                      editVariant(i, {
                        tiers: v.tiers.map((x, n) => (n === k ? { ...x, price: e.target.value } : x)),
                      })
                    }
                  />
                  <button
                    type="button"
                    className="min-h-11 px-2 text-sm font-semibold text-danger"
                    onClick={() => editVariant(i, { tiers: v.tiers.filter((_, n) => n !== k) })}
                  >
                    {t('Quitar')}
                  </button>
                </div>
              ))}
              {errors.fields[`variants.${i}.tiers`] && (
                <p role="alert" className="m-0 text-sm font-semibold text-danger">
                  {errors.fields[`variants.${i}.tiers`]}
                </p>
              )}
              <button
                type="button"
                className="min-h-11 self-start rounded-[10px] border border-dashed border-action px-3.5 text-[15px] font-semibold text-action"
                onClick={() => editVariant(i, { tiers: [...v.tiers, { min: '', price: '' }] })}
              >
                {t('+ Añadir tramo')}
              </button>
            </div>
          </fieldset>
        ))}
        <button
          type="button"
          className="min-h-11 self-start rounded-[10px] border border-dashed border-action px-3.5 text-[15px] font-semibold text-action"
          onClick={() => setVariants((vs) => [...vs, { name: '', price: '', stock: '', tiers: [] }])}
        >
          {t('+ Añadir versión')}
        </button>
      </Card>

      <Card>
        <label className="flex items-center gap-3 text-base font-semibold">
          <input
            type="checkbox"
            className="size-5 accent-[var(--color-action)]"
            checked={base.visible}
            onChange={(e) => setBase({ ...base, visible: e.target.checked })}
          />
          {t('Visible para los clientes')}
        </label>
        <p className="m-0 text-sm text-ink-muted">{t('Desmárcalo para esconderlo sin borrarlo.')}</p>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3">
        {product ? (
          <Button tone="danger" onClick={() => void remove()}>
            {t('Borrar producto…')}
          </Button>
        ) : (
          <span />
        )}
        <Button type="submit" busy={busy}>
          {t('Guardar')}
        </Button>
      </div>
    </form>
  );
}

const listsRoute = getRouteApi('/staff/staff/gb/$id/listas');

export function AccessListCard({
  gbId,
  kind,
  help,
}: {
  gbId: string | null;
  kind: AccessKind;
  help: string;
}) {
  const queryClient = useQueryClient();
  const list = useQuery(staffListQuery(gbId, kind));
  const [email, setEmail] = useState('');
  const key = staffListQuery(gbId, kind).queryKey;
  const add = useMutation({
    mutationFn: () => staffApi.addToList(gbId, kind, email),
    onSuccess: async () => {
      setEmail('');
      await queryClient.invalidateQueries({ queryKey: key });
    },
  });
  const remove = useMutation({
    mutationFn: (entryId: string) => staffApi.removeFromList(gbId, kind, entryId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  return (
    <Card>
      <h2 className="m-0 text-lg">{LIST_LABEL[kind]}</h2>
      <p className="m-0 text-sm text-ink-muted">{help}</p>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {list.data?.map((e) => (
          <li key={e.id} className="flex items-center justify-between gap-2 border-b border-line py-1.5">
            <span className="break-all">{e.email}</span>
            <button
              type="button"
              className="min-h-11 px-2 text-sm font-semibold text-danger"
              onClick={() => remove.mutate(e.id)}
            >
              {t('Quitar')}
            </button>
          </li>
        ))}
        {list.data?.length === 0 && <li className="text-ink-muted">{t('Nadie todavía.')}</li>}
      </ul>
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (email.trim()) add.mutate();
        }}
      >
        <Field
          label={t('Añadir por correo')}
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        {add.isError && <Notice tone="danger">{errorMessage(add.error)}</Notice>}
        <Button type="submit" tone="secondary" busy={add.isPending}>
          {t('Añadir')}
        </Button>
      </form>
    </Card>
  );
}

export function StaffListsPage() {
  const { id } = listsRoute.useParams();
  const gb = useQuery(staffGbQuery(id));
  return (
    <>
      <h1 className="m-0 text-[28px] tracking-tight">{gb.data?.name ?? 'GB'}</h1>
      <GbTabs id={id} />
      <div className="grid gap-4 lg:grid-cols-3">
        <AccessListCard gbId={id} kind="vip" help={t('Ven el GB cuando está marcado «Solo el club VIP».')} />
        <AccessListCard
          gbId={id}
          kind="member"
          help={t('Los únicos que lo ven con el modo privado activado.')}
        />
        <AccessListCard gbId={id} kind="blocked" help={t('No ven este GB aunque cumplan lo demás.')} />
      </div>
      {gb.data?.closesAt && (
        <p className="m-0 text-sm text-ink-muted">{t('Cierra el {a}.', { a: day(gb.data.closesAt) })}</p>
      )}
    </>
  );
}
