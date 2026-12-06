import { useState, type FormEvent, type ReactNode } from 'react';
import { ApiError, errorMessage } from '../../lib/api';
import { Button, Field, Notice } from '../../components/ui';
import { t } from '../../i18n';
import { LanguagePicker } from '../../components/LanguagePicker';

/** Field errors from the API, plus a general message. */
export interface FormErrors {
  message: string | null;
  fields: Record<string, string>;
}

const noErrors: FormErrors = { message: null, fields: {} };

/**
 * Runs a form submission: blocks double sends, keeps the API's messages next
 * to their fields and a general one on top.
 */
export function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<FormErrors>(noErrors);
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setErrors(noErrors);
    try {
      await action();
    } catch (error) {
      const fields = error instanceof ApiError ? error.fields : {};
      setErrors({ message: Object.keys(fields).length > 0 ? null : errorMessage(error), fields });
    } finally {
      setBusy(false);
    }
  };
  return { busy, errors, run };
}

export function FormShell({
  title,
  lead,
  children,
  footer,
}: {
  title: string;
  lead?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="mx-auto flex w-full max-w-[420px] flex-col gap-6 px-6 py-10">
      <div className="flex flex-col gap-1.5">
        <span className="text-[22px] font-bold tracking-tight">veweb</span>
        <h1 className="m-0 text-[28px] tracking-tight">{title}</h1>
        {lead && <p className="m-0 text-base text-ink-muted">{lead}</p>}
      </div>
      {children}
      {footer && <div className="mt-auto text-center text-sm text-ink-muted">{footer}</div>}
      <LanguagePicker className="self-center" />
    </div>
  );
}

/** Email + password; used by sign-in. `onDone` gets what the API answered. */
export function SignInForm({
  onSubmit,
}: {
  onSubmit: (identifier: string, password: string) => Promise<void>;
}) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const { busy, errors, run } = useSubmit();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(() => onSubmit(identifier, password));
  };
  return (
    <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
      {errors.message && <Notice tone="danger">{errors.message}</Notice>}
      <Field
        label={t('Correo electrónico')}
        type="text"
        inputMode="email"
        autoComplete="username"
        value={identifier}
        onChange={(e) => setIdentifier(e.target.value)}
        error={errors.fields.identifier}
        required
      />
      <Field
        label={t('Contraseña')}
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        error={errors.fields.password}
        required
      />
      <Button type="submit" big busy={busy}>
        {t('Entrar')}
      </Button>
    </form>
  );
}

export function SignUpForm({
  fixedEmail,
  onSubmit,
}: {
  /** A personal invitation is for this address only. */
  fixedEmail?: string | null;
  onSubmit: (email: string, password: string) => Promise<void>;
}) {
  const [email, setEmail] = useState(fixedEmail ?? '');
  const [password, setPassword] = useState('');
  const { busy, errors, run } = useSubmit();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(() => onSubmit(email, password));
  };
  return (
    <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
      {errors.message && <Notice tone="danger">{errors.message}</Notice>}
      <Field
        label={t('Correo electrónico')}
        type="email"
        autoComplete="email"
        value={email}
        readOnly={Boolean(fixedEmail)}
        onChange={(e) => setEmail(e.target.value)}
        error={errors.fields.email}
        required
      />
      <Field
        label={t('Contraseña')}
        help={t('Mínimo 10 caracteres. Mejor una frase que solo tú recuerdes.')}
        type="password"
        autoComplete="new-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        error={errors.fields.password}
        required
      />
      <Button type="submit" big busy={busy}>
        {t('Crear cuenta')}
      </Button>
      <p className="m-0 text-sm text-ink-muted">
        {t(
          'Te enviaremos un correo para confirmar que es tuyo. Ábrelo y pulsa el botón; después ya puedes comprar.',
        )}
      </p>
    </form>
  );
}

/** One field for a 6-digit app code or a recovery code. */
export function CodeForm({
  label,
  button,
  onSubmit,
}: {
  label: string;
  button: string;
  onSubmit: (code: string) => Promise<void>;
}) {
  const [code, setCode] = useState('');
  const { busy, errors, run } = useSubmit();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(() => onSubmit(code));
  };
  return (
    <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
      {errors.message && <Notice tone="danger">{errors.message}</Notice>}
      <Field
        label={label}
        inputMode="numeric"
        autoComplete="one-time-code"
        value={code}
        onChange={(e) => setCode(e.target.value)}
        error={errors.fields.code}
        required
      />
      <Button type="submit" big busy={busy}>
        {button}
      </Button>
    </form>
  );
}
