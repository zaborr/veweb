import { en } from './en';
import { it } from './it';
import { pt } from './pt';

/**
 * The web speaks the bot's four languages. Texts are written in Spanish in the
 * code and looked up by that text in the other languages' dictionaries; a
 * text missing there shows in Spanish (a test keeps them complete).
 *
 *   t('Revisa tu pedido')
 *   t('Faltan {amount} para el siguiente análisis.', { amount: money(…) })
 */
export const LANGS = ['es', 'en', 'it', 'pt'] as const;
export type Lang = (typeof LANGS)[number];

export const LANG_NAMES: Record<Lang, string> = {
  es: 'Español',
  en: 'English',
  it: 'Italiano',
  pt: 'Português',
};

export const DICTIONARIES: Record<Exclude<Lang, 'es'>, Record<string, string>> = { en, it, pt };

const STORAGE_KEY = 'veweb-lang';

export function isLang(value: unknown): value is Lang {
  return typeof value === 'string' && (LANGS as readonly string[]).includes(value);
}

/** From a browser code such as "pt-BR": one of ours, English for anything else. */
export function langFrom(code: string | null | undefined): Lang {
  const base = code?.toLowerCase().split(/[-_]/)[0];
  return isLang(base) ? base : 'en';
}

function stored(): Lang | null {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return isLang(value) ? value : null;
  } catch {
    return null;
  }
}

function detect(): Lang {
  const chosen = stored();
  if (chosen) return chosen;
  if (typeof navigator === 'undefined') return 'es';
  for (const code of navigator.languages ?? [navigator.language]) {
    const base = code?.toLowerCase().split(/[-_]/)[0];
    if (isLang(base)) return base;
  }
  return 'en';
}

let current: Lang = detect();
if (typeof document !== 'undefined') document.documentElement.lang = current;

export function lang(): Lang {
  return current;
}

/** Whether the person picked a language on this device. */
export function hasChosenLang(): boolean {
  return stored() !== null;
}

/** Locale for dates and numbers. */
export function locale(): string {
  return { es: 'es-ES', en: 'en-GB', it: 'it-IT', pt: 'pt-PT' }[current];
}

/** Changes the language on this device; the page reloads to show it everywhere. */
export function setLang(next: Lang, reload = true) {
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Private mode: only for this visit.
  }
  current = next;
  if (typeof document !== 'undefined') document.documentElement.lang = next;
  if (reload && typeof window !== 'undefined') window.location.reload();
}

/** Only for tests. */
export function setLangForTests(next: Lang) {
  current = next;
}

export function t(spanish: string, vars?: Record<string, string | number | null | undefined>): string {
  const text = current === 'es' ? spanish : (DICTIONARIES[current][spanish] ?? spanish);
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (whole, key: string) => (key in vars ? String(vars[key] ?? "") : whole));
}

/** "1 unidad" / "3 unidades": the Spanish singular and plural, translated. */
export function plural(n: number, one: string, many: string): string {
  return t(n === 1 ? one : many, { n });
}
