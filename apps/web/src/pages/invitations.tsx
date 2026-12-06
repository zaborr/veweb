import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, Button, Card, Field, Notice } from '../components/ui';
import { meQuery } from '../features/auth/session';
import { invitationsApi, invitationsQuery, type Invitation } from '../features/invitations/api';
import { ApiError, errorMessage } from '../lib/api';
import { day } from '../lib/format';
import { t } from '../i18n';

const STATE: Record<Invitation['state'], { text: string; tone: 'ok' | 'neutral' | 'warn' }> = {
  active: { text: t('Se puede usar'), tone: 'ok' },
  used: { text: t('Usada'), tone: 'neutral' },
  expired: { text: t('Caducada'), tone: 'warn' },
  revoked: { text: t('Anulada'), tone: 'neutral' },
};

/** The new link, shown once, with a button to copy it. */
function NewLink({ link, onClose }: { link: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <Notice tone="ok" title={t('Enlace listo')}>
      <span>
        {t('Cópialo y envíaselo. Por seguridad no se puede volver a ver: si lo pierdes, crea otro.')}
      </span>
      <code className="break-all rounded-[8px] bg-surface p-2 text-[14px]">{link}</code>
      <div className="flex flex-wrap gap-2">
        <Button
          onClick={() => {
            void navigator.clipboard?.writeText(link).then(() => setCopied(true));
          }}
        >
          {copied ? t('Copiado') : t('Copiar el enlace')}
        </Button>
        <Button tone="secondary" onClick={onClose}>
          {t('Hecho')}
        </Button>
      </div>
    </Notice>
  );
}

function NewInvitation({ onLink }: { onLink: (link: string) => void }) {
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<'personal' | 'group'>('personal');
  const [email, setEmail] = useState('');
  const [people, setPeople] = useState('10');
  const [days, setDays] = useState('14');
  const [note, setNote] = useState('');
  const create = useMutation({
    mutationFn: () =>
      invitationsApi.create({
        kind,
        email: kind === 'personal' ? email.trim() || null : null,
        ...(kind === 'group' ? { maxUses: Number(people) } : {}),
        expiresInDays: Number(days),
        note: note.trim() || null,
      }),
    onSuccess: async (res) => {
      setEmail('');
      setNote('');
      onLink(res.link);
      await queryClient.invalidateQueries({ queryKey: invitationsQuery.queryKey });
    },
  });
  const fields = create.error instanceof ApiError ? create.error.fields : {};
  return (
    <Card>
      <h2 className="m-0 text-lg">{t('Invitar')}</h2>
      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="mb-1 text-[15px] font-semibold">{t('¿Para quién?')} </legend>
        <label className="flex min-h-11 items-center gap-3">
          <input
            type="radio"
            className="size-5"
            checked={kind === 'personal'}
            onChange={() => setKind('personal')}
          />
          {t('Una persona (el enlace vale una vez)')}
        </label>
        <label className="flex min-h-11 items-center gap-3">
          <input
            type="radio"
            className="size-5"
            checked={kind === 'group'}
            onChange={() => setKind('group')}
          />
          {t('Un grupo (el mismo enlace para varias personas)')}
        </label>
      </fieldset>
      {kind === 'personal' ? (
        <Field
          label={t('Su correo (opcional)')}
          help={t('Si lo pones, solo podrá crear la cuenta con ese correo.')}
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={fields.email}
        />
      ) : (
        <Field
          label={t('¿Cuántas personas, como mucho?')}
          inputMode="numeric"
          value={people}
          onChange={(e) => setPeople(e.target.value.replace(/\D/g, ''))}
          error={fields.maxUses}
        />
      )}
      <Field
        label={t('Días que vale el enlace')}
        inputMode="numeric"
        value={days}
        onChange={(e) => setDays(e.target.value.replace(/\D/g, ''))}
        error={fields.expiresInDays}
      />
      <Field
        label={t('Nota para ti (opcional)')}
        help={t('Para recordar a quién se lo diste. Solo la ve la administración.')}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      {create.isError && <Notice tone="danger">{errorMessage(create.error)}</Notice>}
      <Button busy={create.isPending} className="self-start" onClick={() => create.mutate()}>
        {t('Crear el enlace')}
      </Button>
    </Card>
  );
}

/** Superadmins: find an account copied from the bot and make its personal link. */
function ClaimBotAccount({ onLink }: { onLink: (link: string) => void }) {
  const queryClient = useQueryClient();
  const [q, setQ] = useState('');
  const search = useQuery({
    queryKey: ['claimable', q],
    queryFn: () => invitationsApi.claimable(q),
    enabled: q.trim().length >= 2,
  });
  const hand = useMutation({
    mutationFn: (accountId: string) =>
      invitationsApi.create({ kind: 'personal', expiresInDays: 14, claimAccountId: accountId }),
    onSuccess: async (res) => {
      onLink(res.link);
      await queryClient.invalidateQueries({ queryKey: invitationsQuery.queryKey });
    },
  });
  return (
    <Card>
      <h2 className="m-0 text-lg">{t('Cuentas del bot sin reclamar')}</h2>
      <p className="m-0 text-[15px] text-ink-muted">
        {t(
          'Quien tenía usuario web en el bot puede entrar con él y su contraseña. Para el resto, busca su @usuario de Telegram (o tg: y su número) y envíale su enlace: al abrirlo crea su contraseña y se queda con sus pedidos.',
        )}
      </p>
      <Field
        label={t('Buscar')}
        placeholder={t('@usuario')}
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {search.data?.accounts.length === 0 && (
        <span className="text-[15px] text-ink-muted">{t('Nadie con ese nombre.')}</span>
      )}
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {search.data?.accounts.map((a) => (
          <li
            key={a.id}
            className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2"
          >
            <span>
              <strong>{a.legacyUsername}</strong>
              <span className="text-sm text-ink-muted">
                {' '}
                · {a.orders === 1 ? t('1 pedido') : t('{orders} pedidos', { orders: a.orders })}
                {a.hasPassword ? t(' · puede entrar con su contraseña del bot') : ''}
              </span>
            </span>
            <Button
              tone="secondary"
              busy={hand.isPending && hand.variables === a.id}
              onClick={() => hand.mutate(a.id)}
            >
              {t('Crear su enlace')}
            </Button>
          </li>
        ))}
      </ul>
      {hand.isError && <Notice tone="danger">{errorMessage(hand.error)}</Notice>}
    </Card>
  );
}

export function InvitationsPage() {
  const me = useQuery(meQuery);
  const list = useQuery(invitationsQuery);
  const queryClient = useQueryClient();
  const [link, setLink] = useState<string | null>(null);
  const revoke = useMutation({
    mutationFn: invitationsApi.revoke,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: invitationsQuery.queryKey }),
  });
  return (
    <>
      <h1 className="m-0 text-[28px] tracking-tight">{t('Invitaciones')}</h1>
      <p className="m-0 text-ink-muted">
        {t('Cuando el registro es solo con invitación, la gente crea su cuenta con un enlace de aquí.')}
      </p>
      {link && <NewLink link={link} onClose={() => setLink(null)} />}
      <div className="grid gap-4 lg:grid-cols-2">
        <NewInvitation onLink={setLink} />
        {me.data?.account?.isSuperadmin && <ClaimBotAccount onLink={setLink} />}
      </div>
      <Card>
        <h2 className="m-0 text-lg">{t('Enlaces creados')}</h2>
        {list.data?.invitations.length === 0 && (
          <span className="text-[15px] text-ink-muted">{t('Todavía ninguno.')}</span>
        )}
        <ul className="m-0 flex list-none flex-col p-0">
          {list.data?.invitations.map((i) => (
            <li
              key={i.id}
              className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-3"
            >
              <span className="flex flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2">
                  <strong>
                    {i.claimUsername
                      ? t('Cuenta del bot {claimUsername}', { claimUsername: i.claimUsername })
                      : i.kind === 'group'
                        ? t('Grupo · {uses} de {maxUses}', { uses: i.uses, maxUses: i.maxUses })
                        : (i.email ?? t('Una persona'))}
                  </strong>
                  <Badge tone={STATE[i.state].tone}>{STATE[i.state].text}</Badge>
                </span>
                <span className="text-sm text-ink-muted">
                  {t('Creada el {a} {b} {c}', {
                    a: day(i.createdAt),
                    b: i.expiresAt ? ` ${t('· vale hasta el {a}', { a: day(i.expiresAt) })}` : '',
                    c: i.note ? ` · ${i.note}` : '',
                  })}
                </span>
              </span>
              {i.state === 'active' && (
                <Button tone="secondary" onClick={() => revoke.mutate(i.id)}>
                  {t('Anular')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
