import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router';
import QRCode from 'qrcode';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { buttonClass, Button, Card, Field, Notice } from '../components/ui';
import { authApi, meQuery } from '../features/auth/session';
import { CodeForm, FormShell, SignInForm, SignUpForm, useSubmit } from '../features/auth/forms';
import { errorMessage } from '../lib/api';
import { AddressesCard, SecurityCard } from './account';
import { LanguagePicker } from '../components/LanguagePicker';
import { testingsApi } from '../features/testings/api';
import { t } from '../i18n';

const linkClass = 'font-semibold text-action';

export function SignInPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  return (
    <FormShell
      title={t('Hola de nuevo')}
      lead={t('Entra con tu correo y tu contraseña.')}
      footer={
        <>
          {t('¿No tienes cuenta?')} {' '}
          <Link to="/alta" className={linkClass}>
            {t('Crear cuenta')} 
          </Link>
        </>
      }
    >
      <SignInForm
        onSubmit={async (identifier, password) => {
          const res = await authApi.signIn(identifier, password);
          await queryClient.invalidateQueries({ queryKey: meQuery.queryKey });
          if (res.account.needsEmail) await navigate({ to: '/completar-cuenta' });
          else if (res.secondStep === 'code') await navigate({ to: '/codigo' });
          else if (res.secondStep === 'setup') await navigate({ to: '/configurar-codigo' });
          else await navigate({ to: '/' });
        }}
      />
      <Link to="/recuperar" className={`${linkClass} self-center text-[15px]`}>
        {t('He olvidado mi contraseña')}
      </Link>
    </FormShell>
  );
}

const signUpRoute = getRouteApi('/public/alta');

export function SignUpPage() {
  const invitacion = signUpRoute.useSearch().invitacion ?? '';
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const registration = useQuery({
    queryKey: ['registration', invitacion],
    queryFn: () => authApi.registration(invitacion || undefined),
  });

  const data = registration.data;
  const invitationOk = data?.invitation?.valid === true;
  const closed = data && data.mode === 'invite' && !invitationOk;

  return (
    <FormShell
      title={t('Crea tu cuenta')}
      lead={t('Solo necesitas un correo y una contraseña.')}
      footer={
        <>
          {t('¿Ya tienes cuenta?')} {' '}
          <Link to="/entrar" className={linkClass}>
            {t('Entrar')} 
          </Link>
        </>
      }
    >
      {registration.isPending && <p className="m-0 text-ink-muted">{t('Un momento…')}</p>}
      {registration.isError && <Notice tone="danger">{errorMessage(registration.error)}</Notice>}
      {data?.invitation && !invitationOk && (
        <Notice tone="warn" title={t('Esta invitación ya no vale')}>
          {t('Puede que haya caducado o que ya se haya usado. Pide otra a quien te la envió.')}
        </Notice>
      )}
      {invitationOk && (
        <Notice tone="ok">{t('Tu invitación ya está puesta. Solo falta tu correo y una contraseña.')}</Notice>
      )}
      {data && closed && !data.invitation && (
        <Notice tone="info" title={t('Hace falta una invitación')}>
          {t('Ahora mismo solo se puede crear una cuenta con invitación. Pídela a quien te habló de veweb.')}
        </Notice>
      )}
      {data && !closed && (
        <SignUpForm
          fixedEmail={data.invitation?.email}
          onSubmit={async (email, password) => {
            await authApi.signUp(email, password, invitationOk ? invitacion : undefined);
            await queryClient.invalidateQueries({ queryKey: meQuery.queryKey });
            await navigate({ to: '/' });
          }}
        />
      )}
    </FormShell>
  );
}

const verifyRoute = getRouteApi('/public/verificar');

export function VerifyEmailPage() {
  const codigo = verifyRoute.useSearch().codigo ?? '';
  const queryClient = useQueryClient();
  const verify = useMutation({
    mutationFn: () => authApi.verifyEmail(codigo),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: meQuery.queryKey }),
  });
  const started = useRef(false);
  useEffect(() => {
    // Once, even when React runs effects twice in development.
    if (started.current) return;
    started.current = true;
    verify.mutate();
  }, [verify]);

  return (
    <FormShell title={t('Confirmar tu correo')}>
      {verify.isPending && <p className="m-0 text-ink-muted">{t('Comprobando el enlace…')}</p>}
      {verify.isSuccess && (
        <Notice tone="ok" title={t('¡Correo confirmado!')}>
          {t('Ya puedes comprar en los GB.')}
        </Notice>
      )}
      {verify.isError && <Notice tone="danger">{errorMessage(verify.error)}</Notice>}
      {!verify.isPending && (
        <Link to="/" className={buttonClass('primary', true)}>
          {t('Ir a la web')}
        </Link>
      )}
    </FormShell>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const { busy, errors, run } = useSubmit();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await authApi.forgotPassword(email);
      setSent(true);
    });
  };
  return (
    <FormShell
      title={t('Recuperar la contraseña')}
      lead={t('Te enviaremos un enlace para elegir una contraseña nueva.')}
      footer={
        <Link to="/entrar" className={linkClass}>
          {t('Volver a entrar')} 
        </Link>
      }
    >
      {sent ? (
        <Notice tone="ok" title={t('Revisa tu correo')}>
          {t(
            'Si hay una cuenta con ese correo, te acabamos de enviar el enlace. Caduca en 1 hora. Mira también en la carpeta de spam.',
          )}
        </Notice>
      ) : (
        <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
          {errors.message && <Notice tone="danger">{errors.message}</Notice>}
          <Field
            label={t('Correo electrónico')}
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={errors.fields.email}
            required
          />
          <Button type="submit" big busy={busy}>
            {t('Enviarme el enlace')}
          </Button>
        </form>
      )}
    </FormShell>
  );
}

/** A bot account signed in with its old username: it gives its email once. */
export function ClaimPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState('');
  const { busy, errors, run } = useSubmit();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await authApi.claim(email);
      await queryClient.invalidateQueries({ queryKey: meQuery.queryKey });
      await navigate({ to: '/' });
    });
  };
  return (
    <FormShell
      title={t('Tu cuenta, ahora en la web')}
      lead={t(
        'Ya tienes tus pedidos aquí. Solo falta tu correo, para entrar con él a partir de ahora y recuperar la contraseña si la olvidas.',
      )}
    >
      <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
        {errors.message && <Notice tone="danger">{errors.message}</Notice>}
        <Field
          label={t('Correo electrónico')}
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={errors.fields.email}
          required
        />
        <Button type="submit" big busy={busy}>
          {t('Guardar mi correo')}
        </Button>
      </form>
    </FormShell>
  );
}

const resetRoute = getRouteApi('/public/nueva-contrasena');

export function ResetPasswordPage() {
  const codigo = resetRoute.useSearch().codigo ?? '';
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  const { busy, errors, run } = useSubmit();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await authApi.resetPassword(codigo, password);
      setDone(true);
    });
  };
  return (
    <FormShell title={t('Elige una contraseña nueva')}>
      {done ? (
        <>
          <Notice tone="ok" title={t('Contraseña cambiada')}>
            {t(
              'Ya puedes entrar con la nueva. Por seguridad hemos cerrado la sesión en los demás dispositivos.',
            )}
          </Notice>
          <Link to="/entrar" className={buttonClass('primary', true)}>
            {t('Entrar')}
          </Link>
        </>
      ) : (
        <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
          {errors.message && <Notice tone="danger">{errors.message}</Notice>}
          <Field
            label={t('Contraseña nueva')}
            help={t('Mínimo 10 caracteres.')}
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={errors.fields.password}
            required
          />
          <Button type="submit" big busy={busy}>
            {t('Guardar la contraseña')}
          </Button>
        </form>
      )}
    </FormShell>
  );
}

export function SecondStepPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  return (
    <FormShell
      title={t('Código de tu app')}
      lead={t('Abre tu app de códigos (Google Authenticator, Aegis…) y escribe los 6 números de veweb.')}
      footer={t('¿Has perdido el móvil? Escribe uno de tus códigos de recuperación.')}
    >
      <CodeForm
        label={t('Código')}
        button={t('Continuar')}
        onSubmit={async (code) => {
          await authApi.secondStep(code);
          await queryClient.invalidateQueries({ queryKey: meQuery.queryKey });
          await navigate({ to: '/' });
        }}
      />
    </FormShell>
  );
}

export function TotpSetupPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [codes, setCodes] = useState<string[] | null>(null);
  const setup = useQuery({
    queryKey: ['totp-setup'],
    queryFn: authApi.totpSetup,
    staleTime: Infinity,
    retry: false,
  });
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => {
    if (setup.data) void QRCode.toDataURL(setup.data.otpauthUrl, { margin: 1, width: 220 }).then(setQr);
  }, [setup.data]);

  if (codes) {
    return (
      <FormShell title={t('Guarda tus códigos de recuperación')}>
        <Notice tone="warn" title={t('Solo se muestran ahora')}>
          {t(
            'Si pierdes el móvil, cada uno de estos códigos te deja entrar una vez. Apúntalos y guárdalos en un sitio seguro.',
          )}
        </Notice>
        <Card>
          <ul className="m-0 grid list-none grid-cols-2 gap-2 p-0 font-mono text-lg">
            {codes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </Card>
        <Button big onClick={() => void navigate({ to: '/' })}>
          {t('Los he guardado')}
        </Button>
      </FormShell>
    );
  }

  return (
    <FormShell
      title={t('Configura tu app de códigos')}
      lead={t(
        'Para entrar en la administración necesitas una app de códigos en el móvil, como Google Authenticator o Aegis.',
      )}
    >
      {setup.isError && <Notice tone="danger">{errorMessage(setup.error)}</Notice>}
      {setup.data && (
        <Card>
          <ol className="m-0 flex flex-col gap-3 pl-5 text-[15px]">
            <li>{t('Abre la app y pulsa «Añadir» o «+».')}</li>
            <li>{t('Escanea este código QR.')}</li>
          </ol>
          {qr && (
            <img src={qr} alt={t('Código QR para la app')} width={220} height={220} className="self-center" />
          )}
          <p className="m-0 text-sm text-ink-muted">
            {t('¿No puedes escanear? Escribe esta clave en la app:')} {' '}
            <code className="break-all rounded bg-page px-1.5 py-0.5 text-ink">{setup.data.secret}</code>
          </p>
        </Card>
      )}
      <CodeForm
        label={t('Escribe el código de 6 números que muestra la app')}
        button={t('Activar')}
        onSubmit={async (code) => {
          const res = await authApi.totpConfirm(code);
          await queryClient.invalidateQueries({ queryKey: meQuery.queryKey });
          setCodes(res.recoveryCodes);
        }}
      />
    </FormShell>
  );
}

export function AccountPage() {
  const me = useQuery(meQuery);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const signOut = useMutation({
    mutationFn: authApi.signOut,
    onSuccess: async () => {
      queryClient.clear();
      await navigate({ to: '/entrar' });
    },
  });
  const account = me.data?.account;
  if (!account) return null;
  return (
    <>
      <h1 className="m-0 text-[26px] tracking-tight">{t('Mi cuenta')}</h1>
      {me.data?.isAdmin && (
        <Link to="/staff" className={`${buttonClass('secondary')} justify-between`}>
          <span>{t('Ir a la administración')}</span>
          <span aria-hidden="true">→</span>
        </Link>
      )}
      <Card>
        <h2 className="m-0 text-[17px]">{t('Tu correo')}</h2>
        <p className="m-0">{account.email ?? t('Todavía no has añadido un correo.')}</p>
        <p className="m-0 text-sm text-ink-muted">
          {account.emailVerified ? t('Confirmado.') : t('Sin confirmar.')}
        </p>
      </Card>
      <Card>
        <h2 className="m-0 text-[17px]">{t('Idioma')}</h2>
        <LanguagePicker />
      </Card>
      <AddressesCard />
      <SecurityCard isRoot={account.isRoot} />
      <AccountSettings
        emailNotifications={account.emailNotifications}
        securityPhrase={account.securityPhrase}
        onSaved={() => void queryClient.invalidateQueries({ queryKey: meQuery.queryKey })}
      />
      {(account.isSuperadmin || account.hasTotp) && (
        <Card>
          <h2 className="m-0 text-[17px]">{t('App de códigos')}</h2>
          <p className="m-0 text-[15px]">
            {account.hasTotp ? t('Activada.') : t('Necesaria para entrar en la administración.')}
          </p>
          {!account.hasTotp && (
            <Link to="/configurar-codigo" className={buttonClass('secondary')}>
              {t('Configurar la app')}
            </Link>
          )}
        </Card>
      )}
      <Button tone="secondary" busy={signOut.isPending} onClick={() => signOut.mutate()}>
        {t('Salir de la cuenta')}
      </Button>
    </>
  );
}

/** Shown on every page until the email is confirmed. */
export function EmailBanner() {
  const me = useQuery(meQuery);
  const resend = useMutation({ mutationFn: authApi.resendVerification });
  const account = me.data?.account;
  if (!account || account.emailVerified || !account.email) return null;
  return (
    <Notice tone="warn" title={t('Confirma tu correo para poder comprar')}>
      <span>{t('Te enviamos un enlace a {email}. Mira también en spam.', { email: account.email })}</span>
      {resend.isSuccess ? (
        <span className="font-semibold">{t('Enviado de nuevo.')}</span>
      ) : (
        <button
          type="button"
          className="self-start font-semibold text-warn-ink underline"
          onClick={() => resend.mutate()}
          disabled={resend.isPending}
        >
          {t('Reenviar el correo')}
        </button>
      )}
    </Notice>
  );
}

function AccountSettings({
  emailNotifications,
  securityPhrase,
  onSaved,
}: {
  emailNotifications: boolean;
  securityPhrase: string | null;
  onSaved: () => void;
}) {
  const [phrase, setPhrase] = useState(securityPhrase ?? '');
  const save = useMutation({
    mutationFn: (body: { emailNotifications?: boolean; securityPhrase?: string | null }) =>
      testingsApi.updateAccount(body),
    onSuccess: onSaved,
  });
  return (
    <Card>
      <h2 className="m-0 text-[17px]">{t('Avisos y seguridad')}</h2>
      <label className="flex items-start gap-3 text-[15px]">
        <input
          type="checkbox"
          className="mt-0.5 size-5"
          checked={emailNotifications}
          onChange={(e) => save.mutate({ emailNotifications: e.target.checked })}
        />
        {t('Avisarme por correo cuando haya novedades (el correo no lleva datos, solo te invita a entrar).')}
      </label>
      <Field
        label={t('Frase de seguridad (opcional)')}
        help={t(
          'Una frase que solo tú conoces. La verás arriba en cada página: si algún día no aparece, no estás en la web buena.',
        )}
        value={phrase}
        onChange={(e) => setPhrase(e.target.value)}
      />
      {save.isError && <Notice tone="danger">{errorMessage(save.error)}</Notice>}
      <Button
        tone="secondary"
        busy={save.isPending}
        className="self-start"
        onClick={() => save.mutate({ securityPhrase: phrase.trim() || null })}
      >
        {t('Guardar la frase')}
      </Button>
    </Card>
  );
}
