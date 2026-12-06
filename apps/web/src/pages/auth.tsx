import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router';
import QRCode from 'qrcode';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { buttonClass, Button, Card, Field, Notice } from '../components/ui';
import { authApi, meQuery } from '../features/auth/session';
import { CodeForm, FormShell, SignInForm, SignUpForm, useSubmit } from '../features/auth/forms';
import { errorMessage } from '../lib/api';
import { AddressesCard, SecurityCard } from './account';
import { testingsApi } from '../features/testings/api';

const linkClass = 'font-semibold text-action';

export function SignInPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  return (
    <FormShell
      title="Hola de nuevo"
      lead="Entra con tu correo y tu contraseña."
      footer={
        <>
          ¿No tienes cuenta?{' '}
          <Link to="/alta" className={linkClass}>
            Crear cuenta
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
        He olvidado mi contraseña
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
      title="Crea tu cuenta"
      lead="Solo necesitas un correo y una contraseña."
      footer={
        <>
          ¿Ya tienes cuenta?{' '}
          <Link to="/entrar" className={linkClass}>
            Entrar
          </Link>
        </>
      }
    >
      {registration.isPending && <p className="m-0 text-ink-muted">Un momento…</p>}
      {registration.isError && <Notice tone="danger">{errorMessage(registration.error)}</Notice>}
      {data?.invitation && !invitationOk && (
        <Notice tone="warn" title="Esta invitación ya no vale">
          Puede que haya caducado o que ya se haya usado. Pide otra a quien te la envió.
        </Notice>
      )}
      {invitationOk && (
        <Notice tone="ok">Tu invitación ya está puesta. Solo falta tu correo y una contraseña.</Notice>
      )}
      {data && closed && !data.invitation && (
        <Notice tone="info" title="Hace falta una invitación">
          Ahora mismo solo se puede crear una cuenta con invitación. Pídela a quien te habló de veweb.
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
    <FormShell title="Confirmar tu correo">
      {verify.isPending && <p className="m-0 text-ink-muted">Comprobando el enlace…</p>}
      {verify.isSuccess && (
        <Notice tone="ok" title="¡Correo confirmado!">
          Ya puedes comprar en los GB.
        </Notice>
      )}
      {verify.isError && <Notice tone="danger">{errorMessage(verify.error)}</Notice>}
      {!verify.isPending && (
        <Link to="/" className={buttonClass('primary', true)}>
          Ir a la web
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
      title="Recuperar la contraseña"
      lead="Te enviaremos un enlace para elegir una contraseña nueva."
      footer={
        <Link to="/entrar" className={linkClass}>
          Volver a entrar
        </Link>
      }
    >
      {sent ? (
        <Notice tone="ok" title="Revisa tu correo">
          Si hay una cuenta con ese correo, te acabamos de enviar el enlace. Caduca en 1 hora. Mira también en
          la carpeta de spam.
        </Notice>
      ) : (
        <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
          {errors.message && <Notice tone="danger">{errors.message}</Notice>}
          <Field
            label="Correo electrónico"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={errors.fields.email}
            required
          />
          <Button type="submit" big busy={busy}>
            Enviarme el enlace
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
      title="Tu cuenta, ahora en la web"
      lead="Ya tienes tus pedidos aquí. Solo falta tu correo, para entrar con él a partir de ahora y recuperar la contraseña si la olvidas."
    >
      <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
        {errors.message && <Notice tone="danger">{errors.message}</Notice>}
        <Field
          label="Correo electrónico"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={errors.fields.email}
          required
        />
        <Button type="submit" big busy={busy}>
          Guardar mi correo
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
    <FormShell title="Elige una contraseña nueva">
      {done ? (
        <>
          <Notice tone="ok" title="Contraseña cambiada">
            Ya puedes entrar con la nueva. Por seguridad hemos cerrado la sesión en los demás dispositivos.
          </Notice>
          <Link to="/entrar" className={buttonClass('primary', true)}>
            Entrar
          </Link>
        </>
      ) : (
        <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
          {errors.message && <Notice tone="danger">{errors.message}</Notice>}
          <Field
            label="Contraseña nueva"
            help="Mínimo 10 caracteres."
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={errors.fields.password}
            required
          />
          <Button type="submit" big busy={busy}>
            Guardar la contraseña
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
      title="Código de tu app"
      lead="Abre tu app de códigos (Google Authenticator, Aegis…) y escribe los 6 números de veweb."
      footer="¿Has perdido el móvil? Escribe uno de tus códigos de recuperación."
    >
      <CodeForm
        label="Código"
        button="Continuar"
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
      <FormShell title="Guarda tus códigos de recuperación">
        <Notice tone="warn" title="Solo se muestran ahora">
          Si pierdes el móvil, cada uno de estos códigos te deja entrar una vez. Apúntalos y guárdalos en un
          sitio seguro.
        </Notice>
        <Card>
          <ul className="m-0 grid list-none grid-cols-2 gap-2 p-0 font-mono text-lg">
            {codes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </Card>
        <Button big onClick={() => void navigate({ to: '/' })}>
          Los he guardado
        </Button>
      </FormShell>
    );
  }

  return (
    <FormShell
      title="Configura tu app de códigos"
      lead="Para entrar en la administración necesitas una app de códigos en el móvil, como Google Authenticator o Aegis."
    >
      {setup.isError && <Notice tone="danger">{errorMessage(setup.error)}</Notice>}
      {setup.data && (
        <Card>
          <ol className="m-0 flex flex-col gap-3 pl-5 text-[15px]">
            <li>Abre la app y pulsa «Añadir» o «+».</li>
            <li>Escanea este código QR.</li>
          </ol>
          {qr && (
            <img src={qr} alt="Código QR para la app" width={220} height={220} className="self-center" />
          )}
          <p className="m-0 text-sm text-ink-muted">
            ¿No puedes escanear? Escribe esta clave en la app:{' '}
            <code className="break-all rounded bg-page px-1.5 py-0.5 text-ink">{setup.data.secret}</code>
          </p>
        </Card>
      )}
      <CodeForm
        label="Escribe el código de 6 números que muestra la app"
        button="Activar"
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
      <h1 className="m-0 text-[26px] tracking-tight">Mi cuenta</h1>
      {me.data?.isAdmin && (
        <Link to="/staff" className={`${buttonClass('secondary')} justify-between`}>
          <span>Ir a la administración</span>
          <span aria-hidden="true">→</span>
        </Link>
      )}
      <Card>
        <h2 className="m-0 text-[17px]">Tu correo</h2>
        <p className="m-0">{account.email ?? 'Todavía no has añadido un correo.'}</p>
        <p className="m-0 text-sm text-ink-muted">
          {account.emailVerified ? 'Confirmado.' : 'Sin confirmar.'}
        </p>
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
          <h2 className="m-0 text-[17px]">App de códigos</h2>
          <p className="m-0 text-[15px]">
            {account.hasTotp ? 'Activada.' : 'Necesaria para entrar en la administración.'}
          </p>
          {!account.hasTotp && (
            <Link to="/configurar-codigo" className={buttonClass('secondary')}>
              Configurar la app
            </Link>
          )}
        </Card>
      )}
      <Button tone="secondary" busy={signOut.isPending} onClick={() => signOut.mutate()}>
        Salir de la cuenta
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
    <Notice tone="warn" title="Confirma tu correo para poder comprar">
      <span>Te enviamos un enlace a {account.email}. Mira también en spam.</span>
      {resend.isSuccess ? (
        <span className="font-semibold">Enviado de nuevo.</span>
      ) : (
        <button
          type="button"
          className="self-start font-semibold text-warn-ink underline"
          onClick={() => resend.mutate()}
          disabled={resend.isPending}
        >
          Reenviar el correo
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
      <h2 className="m-0 text-[17px]">Avisos y seguridad</h2>
      <label className="flex items-start gap-3 text-[15px]">
        <input
          type="checkbox"
          className="mt-0.5 size-5"
          checked={emailNotifications}
          onChange={(e) => save.mutate({ emailNotifications: e.target.checked })}
        />
        Avisarme por correo cuando haya novedades (el correo no lleva datos, solo te invita a entrar).
      </label>
      <Field
        label="Frase de seguridad (opcional)"
        help="Una frase que solo tú conoces. La verás arriba en cada página: si algún día no aparece, no estás en la web buena."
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
        Guardar la frase
      </Button>
    </Card>
  );
}
