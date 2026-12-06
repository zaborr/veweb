import type { ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, Notice } from '../components/ui';
import { serverApi, serverQuery, type ServerAction, type ServerInfo } from '../features/server/api';
import { errorMessage } from '../lib/api';
import { locale, t } from '../i18n';

const ACTION_NAME: Record<ServerAction, string> = {
  status: t('Comprobar ahora'),
  update: t('Actualizar la web'),
  apt: t('Actualizar el sistema'),
  reboot: t('Reiniciar el servidor'),
  backup: t('Hacer una copia'),
  restart: t('Reiniciar la web'),
  prune: t('Liberar espacio'),
};

const DONE: Record<ServerAction, (detail: string) => string> = {
  status: () => t('Datos al día.'),
  update: (d) => t('Web actualizada (versión {d}).', { d }),
  apt: (d) => t('Sistema actualizado: {d} paquetes.', { d }),
  reboot: () => t('El servidor se ha reiniciado.'),
  backup: (d) => t('Copia hecha ({d}).', { d }),
  restart: () => t('La web se ha reiniciado.'),
  prune: (d) => t('Liberados {d} MB.', { d }),
};

/** Asked before running: these stop the web for a while. */
const CONFIRM: Partial<Record<ServerAction, string>> = {
  update: t('La web se reinicia con la versión nueva (antes se hace una copia). ¿Seguimos?'),
  reboot: t(
    'El servidor se apaga y vuelve a encender: la web y el bot no responden un par de minutos. ¿Seguimos?',
  ),
  restart: t('La web deja de responder unos segundos. ¿Seguimos?'),
  apt: t('Se instalan las actualizaciones del sistema. Puede tardar unos minutos. ¿Seguimos?'),
};

const gb = (kb: number) => `${(kb / 1024 / 1024).toFixed(1).replace('.', ',')} GB`;
const ago = (iso: string | null) => {
  if (!iso) return '—';
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return t('ahora mismo');
  if (minutes < 60) return t('hace {minutes} min', { minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 48) return t('hace {hours} h', { hours });
  return t('hace {a} días', { a: Math.round(hours / 24) });
};
const uptime = (s: number | null) => {
  if (s === null) return '—';
  const days = Math.floor(s / 86_400);
  return days > 0 ? t('{days} días', { days }) : `${Math.floor(s / 3600)} h`;
};

function Meter({
  label,
  used,
  total,
  warnAt = 0.85,
}: {
  label: string;
  used: number;
  total: number;
  warnAt?: number;
}) {
  const share = total > 0 ? used / total : 0;
  const pct = Math.round(share * 100);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex justify-between text-[15px]">
        <span className="font-semibold">{label}</span>
        <span className={share >= warnAt ? 'font-bold text-danger' : 'text-ink-soft'}>
          {t('{pct} % usado', { pct })}
        </span>
      </div>
      <div
        className="h-2.5 rounded-full bg-line"
        role="progressbar"
        aria-label={label}
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={`h-2.5 rounded-full ${share >= warnAt ? 'bg-danger' : 'bg-action'}`}
          style={{ width: `${Math.min(100, pct)}%` }}
        />
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-line py-2 text-[15px] last:border-0">
      <span className="text-ink-muted">{label}</span>
      <span className="text-right">{children}</span>
    </div>
  );
}

function MailCard({ mail }: { mail: ServerInfo['mail'] }) {
  const left = Math.max(0, mail.limit - mail.sentToday);
  return (
    <Card>
      <h2 className="m-0 text-lg">{t('Correos de hoy')}</h2>
      <Meter
        label={t('{sentToday} de {limit} enviados', { sentToday: mail.sentToday, limit: mail.limit })}
        used={mail.sentToday}
        total={mail.limit}
      />
      <Row label={t('Quedan hoy')}>{left}</Row>
      {mail.brevoRemaining !== null && <Row label={t('Brevo dice que quedan')}>{mail.brevoRemaining}</Row>}
      <Row label={t('Esperando para salir')}>{mail.queued}</Row>
      <Row label={t('Fallidos (últimas 24 h)')}>
        {mail.failedLastDay > 0 ? <strong className="text-danger">{mail.failedLastDay}</strong> : 0}
      </Row>
      <p className="m-0 text-sm text-ink-muted">
        {t(
          'El contador vuelve a cero a las {a}. Si se llega al límite, los correos esperan al día siguiente; los de entrar y recuperar la contraseña salen primero.',
          { a: new Date(mail.resetsAt).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) },
        )}
      </p>
    </Card>
  );
}

export function ServerPage() {
  const info = useQuery(serverQuery);
  const queryClient = useQueryClient();
  const run = useMutation({
    mutationFn: serverApi.run,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: serverQuery.queryKey }),
  });
  const ask = (action: ServerAction) => {
    const question = CONFIRM[action];
    if (question && !window.confirm(question)) return;
    run.mutate(action);
  };
  if (info.isError) return <Notice tone="danger">{errorMessage(info.error)}</Notice>;
  if (!info.data) return <p>{t('Cargando…')}</p>;
  const { server, mail } = info.data;
  const s = server.status;
  const last = server.lastTask;
  const button = (action: ServerAction, tone: 'primary' | 'secondary' = 'secondary') => (
    <Button tone={tone} disabled={server.busy} onClick={() => ask(action)}>
      {ACTION_NAME[action]}
    </Button>
  );

  return (
    <>
      <h1 className="m-0 text-[28px] tracking-tight">{t('Servidor')}</h1>
      {run.isError && <Notice tone="danger">{errorMessage(run.error)}</Notice>}
      {server.busy && last && (
        <Notice tone="info" title={t('{a}: en marcha…', { a: ACTION_NAME[last.action] ?? 'Tarea' })}>
          {t('Puedes salir de esta página: la tarea sigue sola. Si la web se reinicia, vuelve en un minuto.')}
        </Notice>
      )}
      {!server.busy && last?.finishedAt && (
        <Notice
          tone={last.ok ? 'ok' : 'danger'}
          title={
            last.ok ? DONE[last.action]?.(last.detail) : t('{a}: ha fallado', { a: ACTION_NAME[last.action] })
          }
        >
          <span className="text-sm">
            {ago(last.finishedAt)} · {last.by}
          </span>
          {last.log && (
            <details>
              <summary className="cursor-pointer text-sm font-semibold">{t('Ver el registro')}</summary>
              <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-[8px] bg-surface p-2 text-xs">
                {last.log}
              </pre>
            </details>
          )}
        </Notice>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <MailCard mail={mail} />

        {!server.installed || !s ? (
          <Card>
            <h2 className="m-0 text-lg">{t('El servidor')}</h2>
            <p className="m-0 text-[15px]">
              {t(
                'Para ver aquí el servidor y manejarlo desde la web, hay que instalar una vez sus scripts en él:',
              )}
            </p>
            <code className="rounded-[8px] bg-page p-2 text-sm">{t('sudo ./deploy/host/install.sh')}</code>
          </Card>
        ) : (
          <>
            <Card>
              <div className="flex items-center justify-between gap-2">
                <h2 className="m-0 text-lg">{t('La web')}</h2>
                {s.updates > 0 ? (
                  <Badge tone="warn">{t('Hay versión nueva')}</Badge>
                ) : (
                  <Badge tone="ok">{t('Al día')}</Badge>
                )}
              </div>
              <Row label={t('Versión')}>
                {s.version ?? '—'}
                {s.versionDate ? ` · ${new Date(s.versionDate).toLocaleDateString(locale())}` : ''}
              </Row>
              {s.updates > 0 && (
                <Row
                  label={
                    s.updates === 1
                      ? t('1 cambio nuevo')
                      : t('{updates} cambios nuevos', { updates: s.updates })
                  }
                >
                  {s.updatesLatest}
                </Row>
              )}
              <Row label={t('Partes')}>
                <span className="flex flex-wrap justify-end gap-1.5">
                  {s.services.map((p) => (
                    <Badge key={p.name} tone={p.state === 'running' ? 'ok' : 'warn'}>
                      {p.name}
                      {p.state === 'running' ? '' : ` · ${p.state}`}
                    </Badge>
                  ))}
                </span>
              </Row>
              <div className="flex flex-wrap gap-2">
                {s.updates > 0 && button('update', 'primary')}
                {button('restart')}
              </div>
            </Card>

            <Card>
              <div className="flex items-center justify-between gap-2">
                <h2 className="m-0 text-lg">{t('Máquina')}</h2>
                <span className="text-sm text-ink-muted">{t('Comprobado {a}', { a: ago(s.checkedAt) })}</span>
              </div>
              {s.disk && (
                <Meter
                  label={t('Disco · quedan {a}', { a: gb(s.disk.availableKb) })}
                  used={s.disk.totalKb - s.disk.availableKb}
                  total={s.disk.totalKb}
                />
              )}
              {s.memory && (
                <Meter
                  label={t('Memoria · {a}', { a: gb(s.memory.totalKb) })}
                  used={s.memory.totalKb - s.memory.availableKb}
                  total={s.memory.totalKb}
                  warnAt={0.9}
                />
              )}
              <Row label={t('Encendido')}>{uptime(s.uptimeSeconds)}</Row>
              <Row label={t('Carga')}>
                {s.load ?? '—'}
                {s.cpus ? ` (${s.cpus} CPU)` : ''}
              </Row>
              <div className="flex flex-wrap gap-2">
                {button('prune')}
                {button('status')}
              </div>
            </Card>

            <Card>
              <div className="flex items-center justify-between gap-2">
                <h2 className="m-0 text-lg">{t('Sistema')}</h2>
                {s.rebootRequired && <Badge tone="warn">{t('Pide reiniciar')}</Badge>}
              </div>
              {s.system ? (
                <>
                  <Row label={t('Actualizaciones pendientes')}>
                    {s.system.pending}
                    {s.system.security > 0 && (
                      <strong className="text-danger">
                        {' '}
                        {t('({security} de seguridad)', { security: s.system.security })}
                      </strong>
                    )}
                  </Row>
                  <Row label={t('Actualizaciones automáticas')}>
                    {s.system.automatic ? t('Activadas') : t('Desactivadas')}
                  </Row>
                </>
              ) : (
                <Row label={t('Actualizaciones')}>{t('No disponible')}</Row>
              )}
              <div className="flex flex-wrap gap-2">
                {s.system && s.system.pending > 0 && button('apt', 'primary')}
                {button('reboot')}
              </div>
            </Card>

            <Card>
              <h2 className="m-0 text-lg">{t('Copias de seguridad')}</h2>
              <Row label={t('Última copia')}>
                {s.backup ? (
                  <>
                    {t('{a} · {b} MB', {
                      a: ago(s.backup.at),
                      b: (s.backup.bytes / 1024 / 1024).toFixed(1).replace('.', ','),
                    })}
                  </>
                ) : (
                  <strong className="text-danger">{t('Ninguna todavía')}</strong>
                )}
              </Row>
              <Row label={t('Copia cifrada en Backblaze B2')}>
                {!s.offsite.enabled ? (
                  t('Sin configurar')
                ) : s.offsite.failedAt ? (
                  <strong className="text-danger">
                    {t('Falló {a} {b}', {
                      a: ago(s.offsite.failedAt),
                      b: s.offsite.error ? ` (${s.offsite.error})` : '',
                    })}
                  </strong>
                ) : (
                  t('Subida {a}', { a: ago(s.offsite.okAt) })
                )}
              </Row>
              <p className="m-0 text-sm text-ink-muted">
                {t(
                  'Se hace sola cada noche y antes de cada actualización. Se guardan las de los últimos 14 días.',
                )}
              </p>
              <div className="flex flex-wrap gap-2">{button('backup')}</div>
            </Card>
          </>
        )}
      </div>
    </>
  );
}
