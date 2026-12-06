import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { Badge, Button, Card, Field, Notice } from '../components/ui';
import { adminApi, staffGbsQuery, STATUS_LABEL } from '../features/gbs/api';
import { errorMessage } from '../lib/api';
import { AccessListCard } from './staff';
import { t } from '../i18n';

function EmailAdder({ label, onAdd }: { label: string; onAdd: (email: string) => Promise<unknown> }) {
  const [email, setEmail] = useState('');
  const add = useMutation({
    mutationFn: () => onAdd(email),
    onSuccess: () => setEmail(''),
  });
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (email.trim()) add.mutate();
      }}
    >
      <Field label={label} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      {add.isError && <Notice tone="danger">{errorMessage(add.error)}</Notice>}
      <Button type="submit" tone="secondary" busy={add.isPending}>
        {t('Añadir')}
      </Button>
    </form>
  );
}

function GbAdmins({ gbId }: { gbId: string }) {
  const queryClient = useQueryClient();
  const key = ['admin', 'gb-admins', gbId];
  const admins = useQuery({ queryKey: key, queryFn: () => adminApi.admins(gbId).then((r) => r.admins) });
  const remove = useMutation({
    mutationFn: (accountId: string) => adminApi.removeAdmin(gbId, accountId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-semibold">{t('Admins de este GB')}</span>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {admins.data?.map((a) => (
          <li key={a.id} className="flex items-center justify-between gap-2">
            <span className="break-all">{a.email}</span>
            <button
              type="button"
              className="min-h-11 px-2 text-sm font-semibold text-danger"
              onClick={() => remove.mutate(a.id)}
            >
              {t('Quitar')}
            </button>
          </li>
        ))}
        {admins.data?.length === 0 && <li className="text-sm text-ink-muted">{t('Ninguno todavía.')}</li>}
      </ul>
      <EmailAdder
        label={t('Añadir admin por correo')}
        onAdd={async (email) => {
          await adminApi.addAdmin(gbId, email);
          await queryClient.invalidateQueries({ queryKey: key });
        }}
      />
    </div>
  );
}

export function AdminPage() {
  const queryClient = useQueryClient();
  const gbs = useQuery(staffGbsQuery);
  const superadmins = useQuery({ queryKey: ['admin', 'superadmins'], queryFn: () => adminApi.superadmins() });
  const settings = useQuery({ queryKey: ['admin', 'settings'], queryFn: () => adminApi.settings() });
  const [name, setName] = useState('');
  const create = useMutation({
    mutationFn: () => adminApi.createGb(name),
    onSuccess: async () => {
      setName('');
      await queryClient.invalidateQueries({ queryKey: ['staff', 'gbs'] });
    },
  });
  const removeSuper = useMutation({
    mutationFn: (id: string) => adminApi.removeSuperadmin(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin', 'superadmins'] }),
  });
  const setMode = useMutation({
    mutationFn: (mode: 'open' | 'invite') => adminApi.updateSettings({ registrationMode: mode }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin', 'settings'] }),
  });
  const mode = settings.data?.settings.registrationMode;
  const [banner, setBanner] = useState<string | null>(null);
  const [retention, setRetention] = useState<string | null>(null);
  const saveSettings = useMutation({
    mutationFn: () =>
      adminApi.updateSettings({
        ...(banner !== null ? { banner: banner.trim() || null } : {}),
        ...(retention !== null ? { retentionDays: Number(retention) } : {}),
      }),
    onSuccess: async () => {
      setBanner(null);
      setRetention(null);
      await queryClient.invalidateQueries({ queryKey: ['admin', 'settings'] });
      await queryClient.invalidateQueries({ queryKey: ['site'] });
    },
  });

  return (
    <>
      <h1 className="m-0 text-[28px] tracking-tight">{t('Plataforma')}</h1>

      <Card>
        <h2 className="m-0 text-lg">{t('Registro de cuentas')}</h2>
        <p className="m-0 text-[15px]">
          {t('Ahora mismo:')} {' '}
          <strong>
            {mode === 'open' ? t('abierto, cualquiera puede crear su cuenta') : t('solo con invitación')}
          </strong>
          .
        </p>
        {setMode.isError && <Notice tone="danger">{errorMessage(setMode.error)}</Notice>}
        <div className="flex flex-wrap gap-2">
          <Button tone={mode === 'invite' ? 'primary' : 'secondary'} onClick={() => setMode.mutate('invite')}>
            {t('Solo con invitación')}
          </Button>
          <Button tone={mode === 'open' ? 'primary' : 'secondary'} onClick={() => setMode.mutate('open')}>
            {t('Abierto')}
          </Button>
        </div>
      </Card>

      <Card>
        <h2 className="m-0 text-lg">{t('Aviso en todas las páginas y datos')}</h2>
        <Field
          label={t('Aviso (opcional)')}
          help={t('Se ve arriba en todas las páginas. Déjalo vacío para quitarlo.')}
          value={banner ?? settings.data?.settings.banner ?? ''}
          onChange={(e) => setBanner(e.target.value)}
        />
        <Field
          label={t('Días que se guardan las direcciones tras cerrar un GB')}
          help={t(
            'Pasado este tiempo se borran la dirección y el teléfono de los pedidos enviados; los importes se quedan.',
          )}
          inputMode="numeric"
          value={retention ?? String(settings.data?.settings.retentionDays ?? '')}
          onChange={(e) => setRetention(e.target.value.replace(/\D/g, ''))}
        />
        {saveSettings.isError && <Notice tone="danger">{errorMessage(saveSettings.error)}</Notice>}
        <Button
          tone="secondary"
          busy={saveSettings.isPending}
          className="self-start"
          onClick={() => saveSettings.mutate()}
        >
          {t('Guardar')}
        </Button>
      </Card>

      <Card>
        <h2 className="m-0 text-lg">{t('GB')}</h2>
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) create.mutate();
          }}
        >
          <Field
            label={t('Crear un GB nuevo')}
            help={t('Se crea como borrador: nadie lo ve hasta que lo abráis.')}
            placeholder={t('Nombre del GB')}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          {create.isError && <Notice tone="danger">{errorMessage(create.error)}</Notice>}
          <Button type="submit" busy={create.isPending} className="self-start">
            {t('Crear GB')}
          </Button>
        </form>
        <div className="flex flex-col gap-3">
          {gbs.data?.map((gb) => (
            <details key={gb.id} className="rounded-[12px] border border-line p-3">
              <summary className="flex min-h-11 cursor-pointer items-center gap-3">
                <strong>{gb.name}</strong>
                <Badge tone={gb.status === 'open' ? 'ok' : 'neutral'}>{STATUS_LABEL[gb.status]}</Badge>
                <Link
                  to="/staff/gb/$id"
                  params={{ id: gb.id }}
                  className="ml-auto text-sm font-semibold text-action"
                >
                  {t('Gestionar')}
                </Link>
              </summary>
              <div className="pt-3">
                <GbAdmins gbId={gb.id} />
              </div>
            </details>
          ))}
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <h2 className="m-0 text-lg">{t('Superadmins')}</h2>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {superadmins.data?.superadmins.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2">
                <span className="break-all">{s.email}</span>
                <button
                  type="button"
                  className="min-h-11 px-2 text-sm font-semibold text-danger"
                  onClick={() => {
                    if (window.confirm(t('¿Quitar a {email} como superadmin?', { email: s.email })))
                      removeSuper.mutate(s.id);
                  }}
                >
                  {t('Quitar')}
                </button>
              </li>
            ))}
          </ul>
          <EmailAdder
            label={t('Añadir superadmin por correo')}
            onAdd={async (email) => {
              await adminApi.addSuperadmin(email);
              await queryClient.invalidateQueries({ queryKey: ['admin', 'superadmins'] });
            }}
          />
        </Card>
        <AccessListCard gbId={null} kind="vip" help={t('VIP en todos los GB.')} />
        <AccessListCard gbId={null} kind="blocked" help={t('No ven ningún GB.')} />
      </div>
    </>
  );
}
