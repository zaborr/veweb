import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { Button, Card, Field, Notice } from '../components/ui';
import { useSubmit } from '../features/auth/forms';
import { api, errorMessage } from '../lib/api';
import { addressesQuery, ordersApi, type Address } from '../features/orders/api';
import { AddressForm } from './orders';
import { t } from '../i18n';

/** Mi cuenta: the saved addresses, to add, change and remove. */
export function AddressesCard() {
  const queryClient = useQueryClient();
  const list = useQuery(addressesQuery);
  const [editing, setEditing] = useState<Address | 'new' | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: addressesQuery.queryKey });
  const remove = useMutation({ mutationFn: ordersApi.deleteAddress, onSuccess: refresh });
  return (
    <Card>
      <h2 className="m-0 text-[17px]">{t('Mis direcciones')}</h2>
      <p className="m-0 text-sm text-ink-muted">
        {t(
          'Se guardan cifradas. Al hacer un pedido eliges una; la del pedido se borra un tiempo después de enviarlo.',
        )}
      </p>
      {list.data?.length === 0 && !editing && <p className="m-0">{t('Todavía no tienes ninguna.')}</p>}
      {list.data?.map((a) =>
        editing !== 'new' && editing?.id === a.id ? (
          <AddressForm
            key={a.id}
            initial={a}
            onSaved={async () => {
              setEditing(null);
              await refresh();
            }}
            onCancel={() => setEditing(null)}
          />
        ) : (
          <div
            key={a.id}
            className="flex flex-wrap items-start justify-between gap-3 border-b border-line py-3 last:border-0"
          >
            <div className="flex flex-col text-[15px]">
              <strong>{a.label || t('Dirección')}</strong>
              <span>{a.name}</span>
              <span className="text-ink-soft">
                {a.line1}
                {a.line2 ? `, ${a.line2}` : ''} · {a.postcode} {a.city}
                {a.region ? `, ${a.region}` : ''} · {a.country}
              </span>
              <span className="text-ink-soft">{a.phone}</span>
            </div>
            <div className="flex gap-2">
              <Button tone="secondary" onClick={() => setEditing(a)}>
                {t('Cambiar')}
              </Button>
              <Button
                tone="danger"
                busy={remove.isPending && remove.variables === a.id}
                onClick={() => {
                  if (window.confirm(t('¿Borrar esta dirección? Los pedidos ya hechos no cambian.')))
                    remove.mutate(a.id);
                }}
              >
                {t('Borrar')}
              </Button>
            </div>
          </div>
        ),
      )}
      {remove.isError && <Notice tone="danger">{errorMessage(remove.error)}</Notice>}
      {editing === 'new' ? (
        <AddressForm
          onSaved={async () => {
            setEditing(null);
            await refresh();
          }}
          onCancel={() => setEditing(null)}
        />
      ) : (
        <Button tone="secondary" className="self-start" onClick={() => setEditing('new')}>
          {t('+ Añadir una dirección')}
        </Button>
      )}
    </Card>
  );
}

/** Mi cuenta: a new password, and signing out every browser. */
export function SecurityCard({ isRoot }: { isRoot: boolean }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  const { busy, errors, run } = useSubmit();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setDone(false);
    void run(async () => {
      await api('/auth/password', { body: { current, password } });
      setCurrent('');
      setPassword('');
      setDone(true);
    });
  };
  const everywhere = useMutation({
    mutationFn: () => api('/auth/signout-all', { method: 'POST' }),
    onSuccess: async () => {
      queryClient.clear();
      await navigate({ to: '/entrar' });
    },
  });
  return (
    <Card>
      <h2 className="m-0 text-[17px]">{t('Contraseña y sesiones')}</h2>
      {!isRoot && (
        <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
          {errors.message && !errors.fields.current && !errors.fields.password && (
            <Notice tone="danger">{errors.message}</Notice>
          )}
          {done && (
            <Notice tone="ok">
              {t('Contraseña cambiada. Se ha cerrado la sesión en los demás aparatos.')}
            </Notice>
          )}
          <Field
            label={t('Contraseña actual')}
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            error={errors.fields.current}
          />
          <Field
            label={t('Contraseña nueva')}
            type="password"
            autoComplete="new-password"
            help={t('Al menos 10 caracteres. Mejor tres o cuatro palabras que te acuerdes.')}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={errors.fields.password}
          />
          <Button type="submit" tone="secondary" busy={busy} className="self-start">
            {t('Cambiar la contraseña')}
          </Button>
        </form>
      )}
      <p className="m-0 text-sm text-ink-muted">
        {t(
          '¿Has entrado en un ordenador que no es tuyo, o has perdido el móvil? Cierra la sesión en todas partes.',
        )}
      </p>
      <Button
        tone="secondary"
        busy={everywhere.isPending}
        className="self-start"
        onClick={() => everywhere.mutate()}
      >
        {t('Cerrar sesión en todos los aparatos')}
      </Button>
    </Card>
  );
}
