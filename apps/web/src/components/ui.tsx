import { useId, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';
import { t } from '../i18n';

const cx = (...classes: (string | false | null | undefined)[]) => classes.filter(Boolean).join(' ');

type Tone = 'primary' | 'secondary' | 'success' | 'danger';

const toneClass: Record<Tone, string> = {
  primary: 'bg-action text-white hover:bg-action-hover border border-action',
  secondary: 'bg-surface text-ink border border-line-strong hover:bg-page',
  success: 'bg-ok text-white border border-ok hover:brightness-95',
  danger: 'bg-surface text-danger border border-danger-line hover:bg-danger-soft',
};

export function buttonClass(tone: Tone = 'primary', big = false) {
  return cx(
    'inline-flex items-center justify-center gap-2 rounded-[var(--radius-control)] px-5 font-semibold',
    'transition-colors disabled:cursor-not-allowed disabled:opacity-60',
    big ? 'min-h-14 text-[17px]' : 'min-h-12 text-base',
    toneClass[tone],
  );
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  tone?: Tone;
  big?: boolean;
  /** Shows a busy label and blocks double clicks. */
  busy?: boolean;
}

/** The one button. A screen has a single `primary` main action. */
export function Button({ tone = 'primary', big, busy, className, children, disabled, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={cx(buttonClass(tone, big), className)}
    >
      {busy ? t('Un momento…') : children}
    </button>
  );
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <section
      className={cx(
        'flex flex-col gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-4',
        className,
      )}
    >
      {children}
    </section>
  );
}

interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  /** A short line under the label, in plain words. */
  help?: string;
  error?: string | null;
}

/** A labelled input with its help and its error, wired for screen readers. */
export function Field({ label, help, error, className, ...input }: FieldProps) {
  const id = useId();
  const helpId = help ? `${id}-help` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-[15px] font-semibold">
        {label}
      </label>
      {help && (
        <p id={helpId} className="m-0 text-sm text-ink-muted">
          {help}
        </p>
      )}
      <input
        id={id}
        {...input}
        aria-invalid={error ? true : undefined}
        aria-describedby={[helpId, errorId].filter(Boolean).join(' ') || undefined}
        className={cx(
          'min-h-13 rounded-[var(--radius-control)] border bg-surface px-3.5 text-[17px] text-ink',
          error ? 'border-danger' : 'border-[#9ca3af]',
        )}
      />
      {error && (
        <p id={errorId} role="alert" className="m-0 text-sm font-semibold text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

type NoticeTone = 'info' | 'ok' | 'warn' | 'danger';

const noticeClass: Record<NoticeTone, string> = {
  info: 'bg-action-soft border-action text-action-ink',
  ok: 'bg-ok-soft border-ok-line text-ok-ink',
  warn: 'bg-warn-soft border-warn-line text-warn-ink',
  danger: 'bg-danger-soft border-danger-line text-danger-ink',
};

/** A message box: what happened, and what to do now. */
export function Notice({
  tone = 'info',
  title,
  children,
}: {
  tone?: NoticeTone;
  title?: string;
  children?: ReactNode;
}) {
  return (
    <div
      role={tone === 'danger' || tone === 'warn' ? 'alert' : 'status'}
      className={cx(
        'flex flex-col gap-1 rounded-[var(--radius-control)] border-2 p-4 text-[15px]',
        noticeClass[tone],
      )}
    >
      {title && <strong className="text-base">{title}</strong>}
      {children}
    </div>
  );
}

type BadgeTone = 'neutral' | 'info' | 'ok' | 'warn';

const badgeClass: Record<BadgeTone, string> = {
  neutral: 'bg-[#f3f4f6] text-ink-soft',
  info: 'bg-[#dbeafe] text-action-ink',
  ok: 'bg-[#dcfce7] text-ok-ink',
  warn: 'bg-[#fef3c7] text-warn-ink',
};

export function Badge({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) {
  return (
    <span className={cx('inline-block rounded-full px-2.5 py-1 text-[13px] font-semibold', badgeClass[tone])}>
      {children}
    </span>
  );
}

/** − n + with 44 px buttons. */
export function QuantityStepper({
  value,
  onChange,
  min = 0,
  max,
  label,
}: {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
  /** What is counted, for screen readers: "unidades de Producto A". */
  label: string;
}) {
  const canLess = value > min;
  const canMore = max === undefined || value < max;
  const step = 'size-11 rounded-[var(--radius-control)] border text-[22px] font-semibold disabled:opacity-40';
  return (
    <div className="flex items-center gap-2.5" role="group" aria-label={label}>
      <button
        type="button"
        className={cx(step, 'border-line-strong bg-surface text-ink')}
        aria-label={t('Quitar uno')}
        disabled={!canLess}
        onClick={() => onChange(value - 1)}
      >
        −
      </button>
      <output aria-live="polite" className="min-w-6 text-center text-lg font-bold">
        {value}
      </output>
      <button
        type="button"
        className={cx(step, 'border-action bg-action text-white')}
        aria-label={t('Añadir uno')}
        disabled={!canMore}
        onClick={() => onChange(value + 1)}
      >
        +
      </button>
    </div>
  );
}

/** Numbered step marker of a flow: "Paso 2 de 3". */
export function StepLabel({ current, total }: { current: number; total: number }) {
  return (
    <span className="text-sm text-ink-muted">
      {t('Paso {current} de {total}', { current, total })}
    </span>
  );
}
