import { en } from './en';
import { it } from './it';
import { pt } from './pt';

/**
 * The server's texts (error messages, inbox notices) in the four languages of
 * the web. As on the web, the Spanish text is the key; anything missing from
 * a dictionary, such as a text an organiser wrote, stays as it is.
 */
export const LANGS = ['es', 'en', 'it', 'pt'] as const;
export type Lang = (typeof LANGS)[number];

export function isLang(value: unknown): value is Lang {
  return typeof value === 'string' && (LANGS as readonly string[]).includes(value);
}

/** From a code such as "pt-BR" or a Telegram language: one of ours, English for anything else. */
export function langFrom(code: string | null | undefined): Lang {
  const base = code?.toLowerCase().split(/[-_]/)[0];
  return isLang(base) ? base : 'en';
}

/** The first of ours in an Accept-Language header, or null. */
export function langFromHeader(header: string | null | undefined): Lang | null {
  for (const part of header?.split(',') ?? []) {
    const base = part.trim().split(';')[0]?.toLowerCase().split(/[-_]/)[0];
    if (isLang(base)) return base;
  }
  return null;
}

export type Vars = Record<string, string | number | null | undefined>;

/** A text to show later in someone's language: the Spanish text and its values. */
export interface Msg {
  es: string;
  vars?: Vars;
}

export const msg = (es: string, vars?: Vars): Msg => ({ es, vars });

export const SERVER_DICTIONARIES: Record<Exclude<Lang, 'es'>, Record<string, string>> = { en, it, pt };

function fill(text: string, vars?: Vars): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (whole, key: string) => (key in vars ? String(vars[key] ?? '') : whole));
}

/** `spanish` in `lang`, with its {placeholders} filled in. */
export function tr(lang: Lang, spanish: string, vars?: Vars): string {
  const text = lang === 'es' ? spanish : (SERVER_DICTIONARIES[lang][spanish] ?? spanish);
  return fill(text, vars);
}

/** A plain string is shown as it is (someone wrote it); a Msg is translated. */
export function render(lang: Lang, text: string | Msg): string {
  return typeof text === 'string' ? text : tr(lang, text.es, text.vars);
}

/**
 * A text an organiser wrote in Spanish and, optionally, English: Spanish for
 * Spanish, English for every other language; each falls back to the other
 * when empty.
 */
export function localized(lang: Lang, es: string, en: string | null | undefined): string {
  const english = en?.trim() ? en : null;
  if (lang === 'es') return es.trim() ? es : (english ?? es);
  return english ?? es;
}
