import { formatCents, parseCents } from '@veweb/domain';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { GbTabs } from '../components/StaffShell';
import { Badge, Button, buttonClass, Card, Field, Notice } from '../components/ui';
import { customerGbQuery, staffCatalogQuery, staffGbQuery } from '../features/gbs/api';
import {
  customerTestingsQuery,
  inboxQuery,
  staffTestingsQuery,
  testingsApi,
  type CustomerTesting,
  type StaffTesting,
  type Tier,
} from '../features/testings/api';
import { api, errorMessage } from '../lib/api';
import { day, money } from '../lib/format';
import { t } from '../i18n';

function TierProgress({
  tiers,
  covered,
  potCents,
  currency,
}: {
  tiers: Tier[];
  covered: number;
  potCents: number;
  currency: string;
}) {
  const total = tiers.reduce((sum, tier) => sum + tier.costCents, 0);
  const pct = total === 0 ? 0 : Math.min(100, Math.round((potCents / total) * 100));
  return (
    <div className="flex flex-col gap-2">
      <div className="flex justify-between text-[15px]">
        <span className="text-ink-muted">{t('En el bote')}</span>
        <strong>{t('{a} de {b}', { a: money(potCents, currency), b: money(total, currency) })}</strong>
      </div>
      <div
        className="h-2.5 rounded-full bg-line"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={t('Bote reunido')}
      >
        <div className="h-2.5 rounded-full bg-action" style={{ width: `${pct}%` }} />
      </div>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {tiers.map((tier, i) => (
          <li key={tier.name} className="flex items-center gap-2 text-[15px]">
            <span aria-hidden="true">{i < covered ? '✓' : '○'}</span>
            <span className={i < covered ? 'font-semibold text-ok-ink' : 'text-ink-soft'}>
              {tier.name} · {money(tier.costCents, currency)}
            </span>
            <span className="sr-only">{i < covered ? t('(cubierto)') : t('(falta)')}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const testingsRoute = getRouteApi('/app/gb/$slug/testings');

function JoinForm({ slug, testing, currency }: { slug: string; testing: CustomerTesting; currency: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [extra, setExtra] = useState('');
  const [volunteer, setVolunteer] = useState(false);
  const join = useMutation({
    mutationFn: () => testingsApi.join(slug, testing.id, extra ? (parseCents(extra) ?? 0) : 0, volunteer),
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: ['gb', slug, 'testings'] });
      await navigate({ to: '/pedidos/$id/pagar', params: { id: res.order.id } });
    },
  });
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-[15px]">
        {t('Tu parte:')} <strong>{money(testing.feeCents, currency)}</strong>
        {t('. Si quieres, puedes aportar algo más.')}
      </p>
      <Field
        label={t('Aportación extra (opcional)')}
        inputMode="decimal"
        placeholder="0,00"
        value={extra}
        onChange={(e) => setExtra(e.target.value)}
      />
      <label className="flex items-start gap-3 text-[15px]">
        <input
          type="checkbox"
          className="mt-0.5 size-5"
          checked={volunteer}
          onChange={(e) => setVolunteer(e.target.checked)}
        />
        {t('Puedo donar una unidad para el laboratorio si me toca en el sorteo.')}
      </label>
      {join.isError && <Notice tone="danger">{errorMessage(join.error)}</Notice>}
      <Button busy={join.isPending} onClick={() => join.mutate()}>
        {t('Apuntarme y pagar')}
      </Button>
    </div>
  );
}

/** Where a testing stands: open, pot reached, lab, report. */
function TestingTimeline({ testing }: { testing: CustomerTesting }) {
  const steps = [
    { label: t('Apuntándose'), done: true },
    { label: t('Bote completo'), done: testing.covered > 0 && testing.missingCents === 0 },
    { label: t('En el laboratorio'), done: testing.status === 'closed' || testing.status === 'reported' },
    { label: t('Informe'), done: testing.status === 'reported' },
  ];
  return (
    <ol className="m-0 flex list-none flex-wrap gap-x-3 gap-y-1 p-0 text-sm">
      {steps.map((s) => (
        <li key={s.label} className={s.done ? 'font-semibold text-ok' : 'text-ink-muted'}>
          {s.done ? '✓' : '○'} {s.label}
        </li>
      ))}
    </ol>
  );
}

/** An extra contribution when the pot falls short. */
function TopUpForm({
  slug,
  testing,
  currency,
}: {
  slug: string;
  testing: CustomerTesting;
  currency: string;
}) {
  const navigate = useNavigate();
  const [amount, setAmount] = useState('');
  const send = useMutation({
    mutationFn: () =>
      api<{ order: { id: string } }>(`/gbs/${encodeURIComponent(slug)}/testings/${testing.id}/topup`, {
        body: { amountCents: parseCents(amount) ?? 0 },
      }),
    onSuccess: (res) => navigate({ to: '/pedidos/$id/pagar', params: { id: res.order.id } }),
  });
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        send.mutate();
      }}
    >
      <div className="min-w-[180px] flex-1">
        <Field
          label={t('Aportar algo más ({currency})', { currency })}
          inputMode="decimal"
          placeholder="5,00"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </div>
      <Button type="submit" tone="secondary" busy={send.isPending} disabled={!parseCents(amount)}>
        {t('Aportar')}
      </Button>
      {send.isError && <Notice tone="danger">{errorMessage(send.error)}</Notice>}
    </form>
  );
}

export function TestingsPage() {
  const { slug } = testingsRoute.useParams();
  const gb = useQuery(customerGbQuery(slug));
  const testings = useQuery(customerTestingsQuery(slug));
  const currency = gb.data?.currency ?? 'USD';
  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col gap-4">
      <Link to="/gb/$slug" params={{ slug }} className="text-[15px] font-semibold text-action">
        ← {gb.data?.name ?? t('Volver')}
      </Link>
      <h1 className="m-0 text-[26px] tracking-tight">{t('Testings de laboratorio')}</h1>
      <p className="m-0 text-ink-muted">
        {t(
          'Entre todos pagamos análisis de un laboratorio independiente. Cada análisis se hace cuando el bote llega a su precio.',
        )}
      </p>
      {testings.data?.length === 0 && (
        <Card>
          <p className="m-0">{t('Este GB no tiene testings.')}</p>
        </Card>
      )}
      {testings.data?.map((testing) => (
        <Card key={testing.id}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="m-0 text-lg">{testing.title}</h2>
            <Badge
              tone={
                testing.status === 'reported'
                  ? 'ok'
                  : testing.status === 'open'
                    ? 'info'
                    : testing.status === 'cancelled'
                      ? 'warn'
                      : 'neutral'
              }
            >
              {testing.status === 'open'
                ? t('Abierto')
                : testing.status === 'closed'
                  ? t('Cerrado')
                  : testing.status === 'cancelled'
                    ? t('Cancelado')
                    : t('Informe listo')}
            </Badge>
          </div>
          {testing.status !== 'cancelled' && <TestingTimeline testing={testing} />}
          <span className="text-sm text-ink-muted">
            {t('Laboratorio:')} {testing.labName}
          </span>
          {testing.description && (
            <p className="m-0 whitespace-pre-line text-[15px]">{testing.description}</p>
          )}
          <TierProgress
            tiers={testing.tiers}
            covered={testing.covered}
            potCents={testing.potCents}
            currency={currency}
          />
          {testing.missingCents > 0 && (
            <span className="text-sm text-ink-muted">
              {t('Faltan {a} para el siguiente análisis.', { a: money(testing.missingCents, currency) })}
            </span>
          )}
          {testing.mine?.drawn && (
            <Notice tone="warn" title={t('Te ha tocado donar una unidad')}>
              {t('El organizador te escribirá para explicarte cómo enviarla.')}
            </Notice>
          )}
          {testing.mine && !testing.mine.paid && (
            <Notice tone="warn" title={t('Te falta pagar tu parte')}>
              <Link
                to="/pedidos/$id/pagar"
                params={{ id: testing.mine.orderId }}
                className="font-semibold text-warn-ink underline"
              >
                {t('Pagar ahora')}
              </Link>
            </Notice>
          )}
          {testing.mine?.paid && testing.status !== 'cancelled' && (
            <Notice tone="ok">{t('Estás dentro. Te avisaremos cuando llegue el informe.')}</Notice>
          )}
          {testing.status === 'cancelled' && testing.mine && (
            <Notice tone="info">{t('Se ha cancelado: lo que pagaste se te devuelve.')}</Notice>
          )}
          {testing.mine?.paid &&
            testing.missingCents > 0 &&
            (testing.status === 'open' || testing.status === 'closed') && (
              <TopUpForm slug={slug} testing={testing} currency={currency} />
            )}
          {!testing.mine && testing.status === 'open' && (
            <JoinForm slug={slug} testing={testing} currency={currency} />
          )}
          {testing.draw && (
            <span className="text-sm text-ink-muted">
              {t('Sorteo hecho con el bloque')} <code className="break-all">{testing.draw.blockHash}</code>{' '}
              {t('entre {candidates} voluntarios.', { candidates: testing.draw.candidates })}
            </span>
          )}
          {testing.reports.map((r) => (
            <a key={r.id} href={`/api/reports/${r.fileId}`} className={buttonClass('primary')}>
              {t('Descargar el informe ({a})', { a: day(r.createdAt) })}
            </a>
          ))}
        </Card>
      ))}
    </div>
  );
}

export function InboxPage() {
  const inbox = useQuery(inboxQuery);
  const queryClient = useQueryClient();
  const read = useMutation({
    mutationFn: testingsApi.markRead,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['inbox'] }),
  });
  const unread = inbox.data?.unread ?? 0;
  const markRead = read.mutate;
  useEffect(() => {
    // Opening the inbox marks everything as read, after a moment to see what is new.
    if (unread > 0) {
      const timer = setTimeout(() => markRead(), 3000);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [unread, markRead]);
  return (
    <>
      <h1 className="m-0 text-[26px] tracking-tight">{t('Mensajes')}</h1>
      {inbox.data?.messages.length === 0 && (
        <Card>
          <p className="m-0">{t('No tienes mensajes.')}</p>
        </Card>
      )}
      {inbox.data?.messages.map((m) => (
        <Card key={m.id} className={m.read ? '' : 'border-2 !border-action'}>
          <div className="flex items-start justify-between gap-2">
            <strong>{m.title}</strong>
            <span className="flex-none text-sm text-ink-muted">{day(m.createdAt)}</span>
          </div>
          {m.body && <p className="m-0 whitespace-pre-line text-[15px] text-ink-soft">{m.body}</p>}
          {/* Only our own pages: a message never opens another site. */}
          {m.link?.startsWith('/') && !m.link.startsWith('//') && (
            <a href={m.link} className="self-start font-semibold text-action">
              {t('Ver')}
            </a>
          )}
        </Card>
      ))}
    </>
  );
}

const staffTestingsRoute = getRouteApi('/staff/staff/gb/$id/testings');

function NewTestingForm({ gbId, onDone }: { gbId: string; onDone: () => void }) {
  const catalog = useQuery(staffCatalogQuery(gbId));
  const [form, setForm] = useState({
    title: '',
    titleEn: '',
    labName: '',
    description: '',
    descriptionEn: '',
    productId: '',
    fee: '',
    feeMode: 'optional' as 'optional' | 'mandatory',
  });
  const [tiers, setTiers] = useState<{ name: string; cost: string }[]>([{ name: '', cost: '' }]);
  const labs = useQuery({
    queryKey: ['staff', 'labs'],
    queryFn: () =>
      api<{ labs: { id: string; name: string; tests: { name: string; costCents: number }[] }[] }>(
        '/staff/labs',
      ).then((r) => r.labs),
  });
  const queryClient = useQueryClient();
  const saveLab = useMutation({
    mutationFn: () =>
      api('/staff/labs', {
        body: {
          name: form.labName,
          tests: tiers
            .filter((tier) => tier.name || tier.cost)
            .map((item) => ({ name: item.name, costCents: parseCents(item.cost) ?? 0 })),
        },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['staff', 'labs'] }),
  });
  const applyLab = (id: string) => {
    const lab = labs.data?.find((l) => l.id === id);
    if (!lab) return;
    setForm((f) => ({ ...f, labName: lab.name }));
    setTiers(lab.tests.map((x) => ({ name: x.name, cost: formatCents(x.costCents) })));
  };
  const create = useMutation({
    mutationFn: () =>
      testingsApi.create(gbId, {
        title: form.title,
        titleEn: form.titleEn,
        labName: form.labName,
        description: form.description,
        descriptionEn: form.descriptionEn,
        productId: form.productId || null,
        feeCents: parseCents(form.fee) ?? 0,
        feeMode: form.feeMode,
        tiers: tiers
          .filter((tier) => tier.name || tier.cost)
          .map((item) => ({ name: item.name, costCents: parseCents(item.cost) ?? 0 })),
      }),
    onSuccess: onDone,
  });
  const select = 'min-h-12 rounded-[var(--radius-control)] border border-[#9ca3af] bg-surface px-3 text-base';
  return (
    <Card>
      <h2 className="m-0 text-lg">{t('Nuevo testing')}</h2>
      <Field
        label={t('Título')}
        placeholder={t('Testing de Producto A')}
        value={form.title}
        onChange={(e) => setForm({ ...form, title: e.target.value })}
      />
      {(labs.data?.length ?? 0) > 0 && (
        <label className="flex flex-col gap-1.5 text-[15px] font-semibold">
          {t('Laboratorio guardado (opcional)')}
          <select className={select} defaultValue="" onChange={(e) => applyLab(e.target.value)}>
            <option value="">{t('Escribirlo a mano')}</option>
            {labs.data?.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <Field
        label={t('Laboratorio')}
        value={form.labName}
        onChange={(e) => setForm({ ...form, labName: e.target.value })}
      />
      <Field
        label={t('Explicación para los clientes (opcional)')}
        value={form.description}
        onChange={(e) => setForm({ ...form, description: e.target.value })}
      />
      <details className="rounded-[12px] border border-line p-3">
        <summary className="min-h-11 cursor-pointer content-center text-[15px] font-semibold">
          {t('Versión en inglés (opcional)')}
        </summary>
        <div className="mt-2 flex flex-col gap-3">
          <Field
            label={t('Título en inglés')}
            value={form.titleEn}
            onChange={(e) => setForm({ ...form, titleEn: e.target.value })}
          />
          <Field
            label={t('Explicación en inglés')}
            value={form.descriptionEn}
            onChange={(e) => setForm({ ...form, descriptionEn: e.target.value })}
          />
        </div>
      </details>
      <label className="flex flex-col gap-1.5 text-[15px] font-semibold">
        {t('Producto')}
        <select
          className={select}
          value={form.productId}
          onChange={(e) => setForm({ ...form, productId: e.target.value })}
        >
          <option value="">{t('Ninguno en concreto')}</option>
          {catalog.data?.products.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <div className="grid gap-3 md:grid-cols-2">
        <Field
          label={t('Cuota por persona')}
          inputMode="decimal"
          value={form.fee}
          onChange={(e) => setForm({ ...form, fee: e.target.value })}
        />
        <label className="flex flex-col gap-1.5 text-[15px] font-semibold">
          {t('¿Quién paga la cuota?')}
          <select
            className={select}
            value={form.feeMode}
            onChange={(e) => setForm({ ...form, feeMode: e.target.value as 'optional' | 'mandatory' })}
          >
            <option value="optional">{t('Quien quiera apuntarse')}</option>
            <option value="mandatory">{t('Todos los que compren el producto')}</option>
          </select>
        </label>
      </div>
      <span className="text-[15px] font-semibold">{t('Análisis, en orden, con su precio')}</span>
      {tiers.map((tier, i) => (
        <div key={i} className="grid grid-cols-[2fr_1fr_auto] items-end gap-2">
          <Field
            label={t('Análisis')}
            value={tier.name}
            onChange={(e) => setTiers(tiers.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
          />
          <Field
            label={t('Precio')}
            inputMode="decimal"
            value={tier.cost}
            onChange={(e) => setTiers(tiers.map((x, j) => (j === i ? { ...x, cost: e.target.value } : x)))}
          />
          <Button
            tone="danger"
            aria-label={t('Quitar el análisis')}
            disabled={tiers.length === 1}
            onClick={() => setTiers(tiers.filter((_, j) => j !== i))}
          >
            ×
          </Button>
        </div>
      ))}
      <button
        type="button"
        className="min-h-11 self-start text-[15px] font-semibold text-action"
        onClick={() => setTiers([...tiers, { name: '', cost: '' }])}
      >
        {t('+ Añadir análisis')}
      </button>
      <button
        type="button"
        className="min-h-11 self-start text-[15px] font-semibold text-action"
        disabled={saveLab.isPending}
        onClick={() => saveLab.mutate()}
      >
        {t('Guardar este laboratorio y sus precios para otros testings')}
      </button>
      {saveLab.isSuccess && <Notice tone="ok">{t('Laboratorio guardado.')}</Notice>}
      {saveLab.isError && <Notice tone="danger">{errorMessage(saveLab.error)}</Notice>}
      {create.isError && <Notice tone="danger">{errorMessage(create.error)}</Notice>}
      <Button busy={create.isPending} className="self-start" onClick={() => create.mutate()}>
        {t('Crear testing')}
      </Button>
    </Card>
  );
}

function StaffTestingCard({
  gbId,
  testing,
  currency,
}: {
  gbId: string;
  testing: StaffTesting;
  currency: string;
}) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['staff', 'gb', gbId, 'testings'] });
  const [block, setBlock] = useState('');
  const status = useMutation({
    mutationFn: (s: 'open' | 'closed') => testingsApi.setStatus(gbId, testing.id, s),
    onSuccess: refresh,
  });
  const draw = useMutation({
    mutationFn: () => testingsApi.draw(gbId, testing.id, block),
    onSuccess: refresh,
  });
  const upload = useMutation({
    mutationFn: (file: File) => testingsApi.uploadReport(gbId, testing.id, file),
    onSuccess: refresh,
  });
  const remind = useMutation({
    mutationFn: (who: 'unpaid' | 'participants' | 'buyers') =>
      api<{ sent: number }>(`/staff/gbs/${gbId}/testings/${testing.id}/remind`, { body: { who } }),
  });
  const cancel = useMutation({
    mutationFn: (reason: string) =>
      api(`/staff/gbs/${gbId}/testings/${testing.id}/cancel`, { body: { reason } }),
    onSuccess: refresh,
  });
  const settle = useMutation({
    mutationFn: () => api(`/staff/gbs/${gbId}/testings/${testing.id}/settle`, { body: {} }),
    onSuccess: refresh,
  });
  const paid = testing.entries.filter((e) => e.paid);
  const winner = testing.entries.find((e) => e.winner);
  const live = testing.status === 'open' || testing.status === 'closed';
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 text-lg">{testing.title}</h2>
        <Badge>
          {testing.status === 'open'
            ? t('Abierto')
            : testing.status === 'closed'
              ? t('Cerrado')
              : testing.status === 'cancelled'
                ? t('Cancelado')
                : t('Informe enviado')}
        </Badge>
      </div>
      <span className="text-sm text-ink-muted">
        {t('{labName} · cuota {b} · {c}', {
          labName: testing.labName,
          b: money(testing.feeCents, currency),
          c: testing.feeMode === 'mandatory' ? t('obligatoria con el producto') : 'voluntaria',
        })}
      </span>
      <TierProgress
        tiers={testing.tiers}
        covered={testing.covered}
        potCents={testing.potCents}
        currency={currency}
      />
      <details>
        <summary className="min-h-11 cursor-pointer font-semibold">
          {t('Participantes: {a} pagados de {b}', { a: paid.length, b: testing.entries.length })}
        </summary>
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[15px]">
          {testing.entries.map((e) => (
            <li key={e.id}>
              #{e.orderNumber} · {e.email ?? '—'} · {money(e.amountCents, currency)} ·{' '}
              {e.paid ? 'pagado' : t('sin pagar')}
              {e.volunteer ? t(' · voluntario') : ''}
              {e.winner ? t(' · le toca donar') : ''}
              {e.topUp ? t(' · aportación extra') : ''}
            </li>
          ))}
        </ul>
      </details>
      <div className="flex flex-wrap gap-2">
        {testing.status === 'open' && (
          <Button tone="secondary" onClick={() => status.mutate('closed')}>
            {t('Cerrar el testing')}
          </Button>
        )}
        {testing.status === 'closed' && (
          <Button tone="secondary" onClick={() => status.mutate('open')}>
            {t('Reabrir')}
          </Button>
        )}
        {live && (
          <Button
            tone="secondary"
            onClick={() => {
              const reason = window.prompt(t('¿Por qué se cancela? (lo verá el cliente)'));
              if (reason && reason.trim().length >= 3) cancel.mutate(reason.trim());
            }}
          >
            {t('Cancelar el testing…')}
          </Button>
        )}
      </div>
      {live && (
        <div className="flex flex-col gap-1.5">
          <span className="text-[15px] font-semibold">{t('Avisar')}</span>
          <div className="flex flex-wrap gap-2">
            <Button
              tone="secondary"
              busy={remind.isPending && remind.variables === 'unpaid'}
              onClick={() => remind.mutate('unpaid')}
            >
              {t('A quien no ha pagado su parte')}
            </Button>
            {testing.missingCents > 0 && (
              <Button
                tone="secondary"
                busy={remind.isPending && remind.variables === 'participants'}
                onClick={() => remind.mutate('participants')}
              >
                {t('Pedir más aportaciones')}
              </Button>
            )}
            {testing.productId && (
              <Button
                tone="secondary"
                busy={remind.isPending && remind.variables === 'buyers'}
                onClick={() => remind.mutate('buyers')}
              >
                {t('Invitar a quien compró el producto')}
              </Button>
            )}
          </div>
          {remind.isSuccess && (
            <Notice tone="ok">{t('Avisadas {n} personas.', { n: remind.data.sent })}</Notice>
          )}
          {remind.isError && <Notice tone="danger">{errorMessage(remind.error)}</Notice>}
          {cancel.isError && <Notice tone="danger">{errorMessage(cancel.error)}</Notice>}
        </div>
      )}
      {!testing.draw ? (
        <div className="flex flex-col gap-2">
          <Field
            label={t('Sorteo del donante: hash de un bloque de Bitcoin')}
            help={t('Elige un bloque futuro y anúncialo antes; cuando salga, pega aquí su hash.')}
            value={block}
            onChange={(e) => setBlock(e.target.value)}
          />
          {draw.isError && <Notice tone="danger">{errorMessage(draw.error)}</Notice>}
          <Button tone="secondary" busy={draw.isPending} className="self-start" onClick={() => draw.mutate()}>
            {t('Hacer el sorteo')}
          </Button>
        </div>
      ) : (
        <Notice tone="ok" title={t('Sorteo hecho')}>
          {t('Le toca donar a {a} (pedido #{orderNumber}). Bloque', {
            a: winner?.email ?? t('un participante'),
            orderNumber: winner?.orderNumber,
          })}
          <code className="break-all">{testing.draw.blockHash}</code>
          {t(', {a} voluntarios.', { a: testing.draw.candidates.length })}
        </Notice>
      )}
      {testing.draw && testing.productId && !testing.settledAt && testing.status !== 'cancelled' && (
        <div className="flex flex-col gap-1.5">
          <Button
            tone="secondary"
            busy={settle.isPending}
            className="self-start"
            onClick={() => settle.mutate()}
          >
            {t('Descontar la unidad donada de su pedido')}
          </Button>
          {settle.isError && <Notice tone="danger">{errorMessage(settle.error)}</Notice>}
        </div>
      )}
      {testing.settledAt && (
        <span className="text-sm text-ok">{t('Unidad donada descontada de su pedido.')}</span>
      )}
      <label className={`${buttonClass('secondary')} cursor-pointer self-start`}>
        {upload.isPending ? t('Subiendo…') : t('Subir el informe (PDF o foto)')}
        <input
          type="file"
          accept="application/pdf,image/*"
          className="sr-only"
          onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])}
        />
      </label>
      {upload.isError && <Notice tone="danger">{errorMessage(upload.error)}</Notice>}
      {testing.reports.map((r) => (
        <a
          key={r.id}
          href={`/api/staff/gbs/${gbId}/reports/${r.fileId}`}
          className="text-[15px] font-semibold text-action"
        >
          {t('Informe del {a}', { a: day(r.createdAt) })}
        </a>
      ))}
    </Card>
  );
}

export function StaffTestingsPage() {
  const { id } = staffTestingsRoute.useParams();
  const gb = useQuery(staffGbQuery(id));
  const testings = useQuery(staffTestingsQuery(id));
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const currency = gb.data?.currency ?? 'USD';
  return (
    <>
      <h1 className="m-0 text-[28px] tracking-tight">{gb.data?.name ?? 'GB'}</h1>
      <GbTabs id={id} />
      {creating ? (
        <NewTestingForm
          gbId={id}
          onDone={async () => {
            setCreating(false);
            await queryClient.invalidateQueries({ queryKey: ['staff', 'gb', id, 'testings'] });
          }}
        />
      ) : (
        <Button className="self-start" onClick={() => setCreating(true)}>
          {t('+ Nuevo testing')}
        </Button>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {testings.data?.map((testing) => (
          <StaffTestingCard key={testing.id} gbId={id} testing={testing} currency={currency} />
        ))}
      </div>
    </>
  );
}

const broadcastRoute = getRouteApi('/staff/staff/gb/$id/mensajes');

export function StaffBroadcastPage() {
  const { id } = broadcastRoute.useParams();
  const gb = useQuery(staffGbQuery(id));
  const [form, setForm] = useState({ title: '', body: '', audience: 'buyers' as 'buyers' | 'paid' });
  const send = useMutation({
    mutationFn: () => testingsApi.broadcast(id, form),
    onSuccess: () => setForm({ ...form, title: '', body: '' }),
  });
  return (
    <>
      <h1 className="m-0 text-[28px] tracking-tight">{gb.data?.name ?? 'GB'}</h1>
      <GbTabs id={id} />
      <Card>
        <h2 className="m-0 text-lg">{t('Escribir a los compradores')}</h2>
        <p className="m-0 text-sm text-ink-muted">
          {t('Les llega al buzón de la web, y un aviso por correo a quien los tenga activados.')}
        </p>
        <Field
          label={t('Título')}
          value={form.title}
          onChange={(e) => setForm({ ...form, title: e.target.value })}
        />
        <div className="flex flex-col gap-1.5">
          <label htmlFor="body" className="text-[15px] font-semibold">
            {t('Mensaje')}
          </label>
          <textarea
            id="body"
            rows={6}
            className="rounded-[var(--radius-control)] border border-[#9ca3af] bg-surface p-3 text-base"
            value={form.body}
            onChange={(e) => setForm({ ...form, body: e.target.value })}
          />
        </div>
        <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
          <legend className="mb-1 text-[15px] font-semibold">{t('¿A quién?')} </legend>
          <label className="flex min-h-11 items-center gap-3">
            <input
              type="radio"
              className="size-5"
              checked={form.audience === 'buyers'}
              onChange={() => setForm({ ...form, audience: 'buyers' })}
            />
            {t('A todos los que tienen un pedido')}
          </label>
          <label className="flex min-h-11 items-center gap-3">
            <input
              type="radio"
              className="size-5"
              checked={form.audience === 'paid'}
              onChange={() => setForm({ ...form, audience: 'paid' })}
            />
            {t('Solo a quienes ya han pagado')}
          </label>
        </fieldset>
        {send.isError && <Notice tone="danger">{errorMessage(send.error)}</Notice>}
        {send.isSuccess && (
          <Notice tone="ok">
            {t('Enviado a {recipients} personas.', { recipients: send.data.broadcast.recipients })}
          </Notice>
        )}
        <Button busy={send.isPending} className="self-start" onClick={() => send.mutate()}>
          {t('Enviar')}
        </Button>
      </Card>
    </>
  );
}
