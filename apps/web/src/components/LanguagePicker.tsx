import { useQuery } from '@tanstack/react-query';
import { meQuery } from '../features/auth/session';
import { lang, LANG_NAMES, LANGS, setLang, t, type Lang } from '../i18n';
import { api } from '../lib/api';

/**
 * The language of the web, as a plain selector with each language in its
 * own name. Signed in, the choice is also saved to the account (for emails).
 */
export function LanguagePicker({ className = '' }: { className?: string }) {
  const me = useQuery({ ...meQuery, retry: false });
  const change = async (next: Lang) => {
    if (me.data?.account) {
      try {
        await api('/account', { method: 'PATCH', body: { language: next } });
      } catch {
        // The device still changes; the account can be set again later.
      }
    }
    setLang(next);
  };
  return (
    <label className={`flex items-center gap-2 text-[15px] ${className}`}>
      <span aria-hidden="true">🌐</span>
      <span className="sr-only">{t('Idioma')}</span>
      <select
        className="min-h-11 rounded-[var(--radius-control)] border border-line bg-surface px-2 text-[15px]"
        value={lang()}
        onChange={(e) => void change(e.target.value as Lang)}
      >
        {LANGS.map((code) => (
          <option key={code} value={code}>
            {LANG_NAMES[code]}
          </option>
        ))}
      </select>
    </label>
  );
}
