import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { adminApi } from '../features/gbs/api';
import { errorMessage } from '../lib/api';
import { t } from '../i18n';
import { Button, Field, Notice } from './ui';

export function EmailAdder({ label, onAdd }: { label: string; onAdd: (email: string) => Promise<unknown> }) {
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

/** The admins of a GB; who may change the team also sees how to. */
export function GbAdmins({ gbId, canEdit = true }: { gbId: string; canEdit?: boolean }) {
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
            {canEdit && (
              <button
                type="button"
                className="min-h-11 px-2 text-sm font-semibold text-danger"
                onClick={() => remove.mutate(a.id)}
              >
                {t('Quitar')}
              </button>
            )}
          </li>
        ))}
        {admins.data?.length === 0 && <li className="text-sm text-ink-muted">{t('Ninguno todavía.')}</li>}
      </ul>
      {remove.isError && <Notice tone="danger">{errorMessage(remove.error)}</Notice>}
      {canEdit && (
        <EmailAdder
          label={t('Añadir admin por correo')}
          onAdd={async (email) => {
            await adminApi.addAdmin(gbId, email);
            await queryClient.invalidateQueries({ queryKey: key });
          }}
        />
      )}
    </div>
  );
}
