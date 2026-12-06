/**
 * Every email veweb sends. The rule: no data. No products, amounts,
 * addresses, hashes, wallets, GB names or order numbers; not even in the
 * subject. An email says there is news and invites to open the site, where
 * the details are shown after signing in. The only parameter an email takes
 * is a one-time link (confirm the address, set a new password).
 */
export type TemplateName =
  | 'verify_email'
  | 'reset_password'
  | 'password_changed'
  /** Something changed in one of your orders, testings or messages. */
  | 'news'
  /** Admins: there are tasks waiting (no count, no detail). */
  | 'admin_tasks';

interface Text {
  subject: string;
  lines: string[];
  button: string;
  /** Where the button goes: the one-time link, or the site. */
  usesLink: boolean;
  footer: string;
}

export type MailLang = 'es' | 'en' | 'it' | 'pt';

const ES: Record<TemplateName, (site: string) => Text> = {
  verify_email: (site) => ({
    subject: 'Confirma tu correo',
    lines: [`Para terminar de crear tu cuenta en ${site}, confirma que este correo es tuyo.`],
    button: 'Confirmar mi correo',
    usesLink: true,
    footer: 'El enlace sirve una vez y caduca en 24 horas. Si no has sido tú, puedes ignorar este correo.',
  }),
  reset_password: (site) => ({
    subject: 'Cambia tu contraseña',
    lines: [
      `Alguien ha pedido cambiar la contraseña de tu cuenta en ${site}.`,
      'Pulsa el botón para elegir una nueva.',
    ],
    button: 'Elegir una contraseña nueva',
    usesLink: true,
    footer: 'El enlace sirve una vez y caduca en 1 hora. Si no has sido tú, puedes ignorar este correo.',
  }),
  password_changed: (site) => ({
    subject: 'Tu contraseña ha cambiado',
    lines: [`La contraseña de tu cuenta en ${site} se acaba de cambiar.`],
    button: `Entrar en ${site}`,
    usesLink: false,
    footer: 'Si no has sido tú, entra y pide un cambio de contraseña ahora mismo.',
  }),
  news: (site) => ({
    subject: `Tienes una novedad en ${site}`,
    lines: ['Hay una novedad en tu cuenta.', `Entra en ${site} para verla.`],
    button: 'Ver la novedad',
    usesLink: false,
    footer: 'Puedes dejar de recibir estos avisos en «Mi cuenta».',
  }),
  admin_tasks: (site) => ({
    subject: `Tienes tareas pendientes en ${site}`,
    lines: [`Hay tareas pendientes en la administración de ${site}.`],
    button: 'Ver las tareas',
    usesLink: false,
    footer: 'Este aviso llega como mucho una vez al día.',
  }),
};

const EN: Record<TemplateName, (site: string) => Text> = {
  verify_email: (site) => ({
    subject: 'Confirm your email',
    lines: [`To finish creating your account on ${site}, confirm that this email is yours.`],
    button: 'Confirm my email',
    usesLink: true,
    footer: "The link works once and expires in 24 hours. If it wasn't you, you can ignore this email.",
  }),
  reset_password: (site) => ({
    subject: 'Change your password',
    lines: [
      `Someone asked to change the password of your account on ${site}.`,
      'Tap the button to choose a new one.',
    ],
    button: 'Choose a new password',
    usesLink: true,
    footer: "The link works once and expires in 1 hour. If it wasn't you, you can ignore this email.",
  }),
  password_changed: (site) => ({
    subject: 'Your password has changed',
    lines: [`The password of your account on ${site} has just been changed.`],
    button: `Go to ${site}`,
    usesLink: false,
    footer: "If it wasn't you, sign in and ask for a password change right now.",
  }),
  news: (site) => ({
    subject: `You have news on ${site}`,
    lines: ['There is news in your account.', `Go to ${site} to see it.`],
    button: 'See the news',
    usesLink: false,
    footer: 'You can stop these notices in «My account».',
  }),
  admin_tasks: (site) => ({
    subject: `You have pending tasks on ${site}`,
    lines: [`There are pending tasks in the administration of ${site}.`],
    button: 'See the tasks',
    usesLink: false,
    footer: 'This notice arrives at most once a day.',
  }),
};

const IT: Record<TemplateName, (site: string) => Text> = {
  verify_email: (site) => ({
    subject: 'Conferma la tua email',
    lines: [`Per finire di creare il tuo account su ${site}, conferma che questa email è tua.`],
    button: 'Conferma la mia email',
    usesLink: true,
    footer: 'Il link funziona una volta e scade tra 24 ore. Se non sei stato tu, puoi ignorare questa email.',
  }),
  reset_password: (site) => ({
    subject: 'Cambia la tua password',
    lines: [
      `Qualcuno ha chiesto di cambiare la password del tuo account su ${site}.`,
      'Premi il pulsante per sceglierne una nuova.',
    ],
    button: 'Scegli una nuova password',
    usesLink: true,
    footer: 'Il link funziona una volta e scade tra 1 ora. Se non sei stato tu, puoi ignorare questa email.',
  }),
  password_changed: (site) => ({
    subject: 'La tua password è cambiata',
    lines: [`La password del tuo account su ${site} è appena stata cambiata.`],
    button: `Entra su ${site}`,
    usesLink: false,
    footer: 'Se non sei stato tu, entra e chiedi subito un cambio di password.',
  }),
  news: (site) => ({
    subject: `Hai una novità su ${site}`,
    lines: ["C'è una novità nel tuo account.", `Entra su ${site} per vederla.`],
    button: 'Vedi la novità',
    usesLink: false,
    footer: 'Puoi smettere di ricevere questi avvisi in «Il mio account».',
  }),
  admin_tasks: (site) => ({
    subject: `Hai attività in sospeso su ${site}`,
    lines: [`Ci sono attività in sospeso nell'amministrazione di ${site}.`],
    button: 'Vedi le attività',
    usesLink: false,
    footer: 'Questo avviso arriva al massimo una volta al giorno.',
  }),
};

const PT: Record<TemplateName, (site: string) => Text> = {
  verify_email: (site) => ({
    subject: 'Confirma o teu email',
    lines: [`Para terminar de criar a tua conta em ${site}, confirma que este email é teu.`],
    button: 'Confirmar o meu email',
    usesLink: true,
    footer: 'O link funciona uma vez e expira em 24 horas. Se não foste tu, podes ignorar este email.',
  }),
  reset_password: (site) => ({
    subject: 'Muda a tua palavra-passe',
    lines: [
      `Alguém pediu para mudar a palavra-passe da tua conta em ${site}.`,
      'Carrega no botão para escolher uma nova.',
    ],
    button: 'Escolher uma palavra-passe nova',
    usesLink: true,
    footer: 'O link funciona uma vez e expira em 1 hora. Se não foste tu, podes ignorar este email.',
  }),
  password_changed: (site) => ({
    subject: 'A tua palavra-passe mudou',
    lines: [`A palavra-passe da tua conta em ${site} acabou de ser alterada.`],
    button: `Entrar em ${site}`,
    usesLink: false,
    footer: 'Se não foste tu, entra e pede já uma mudança de palavra-passe.',
  }),
  news: (site) => ({
    subject: `Tens uma novidade em ${site}`,
    lines: ['Há uma novidade na tua conta.', `Entra em ${site} para a ver.`],
    button: 'Ver a novidade',
    usesLink: false,
    footer: 'Podes deixar de receber estes avisos em «A minha conta».',
  }),
  admin_tasks: (site) => ({
    subject: `Tens tarefas pendentes em ${site}`,
    lines: [`Há tarefas pendentes na administração de ${site}.`],
    button: 'Ver as tarefas',
    usesLink: false,
    footer: 'Este aviso chega no máximo uma vez por dia.',
  }),
};

const TEXTS: Record<MailLang, Record<TemplateName, (site: string) => Text>> = {
  es: ES,
  en: EN,
  it: IT,
  pt: PT,
};

export const MAIL_LANGS = Object.keys(TEXTS) as MailLang[];

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The subject, plain text and HTML of an email, in the person's language. */
export function renderEmail(
  template: TemplateName,
  params: Record<string, string>,
  site: { name: string; url: string },
  lang: MailLang = 'es',
): RenderedEmail {
  const text = (TEXTS[lang] ?? ES)[template](site.name);
  const href = text.usesLink ? params.link : site.url;
  if (!href || !/^https?:\/\//.test(href)) throw new Error(`Email ${template} needs an http(s) link`);
  if (text.usesLink && !href.startsWith(site.url))
    throw new Error(`Email ${template} links outside the site`);

  const plain = [...text.lines, '', `${text.button}: ${href}`, '', text.footer].join('\n');
  const paragraphs = text.lines
    .map(
      (line) =>
        `<p style="margin:0 0 12px;font-size:16px;line-height:1.5;color:#111827">${escapeHtml(line)}</p>`,
    )
    .join('');
  const html = `<!doctype html><html lang="${lang}"><body style="margin:0;padding:24px;background:#f4f6f8;font-family:system-ui,-apple-system,'Segoe UI',sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:1px solid #e5e7eb;border-radius:16px">
<tr><td style="padding:28px 24px">
<p style="margin:0 0 20px;font-size:20px;font-weight:700;color:#111827">${escapeHtml(site.name)}</p>
${paragraphs}
<p style="margin:24px 0"><a href="${escapeHtml(href)}" style="display:inline-block;background:#1d4ed8;color:#ffffff;text-decoration:none;font-weight:700;font-size:16px;padding:14px 22px;border-radius:12px">${escapeHtml(text.button)}</a></p>
<p style="margin:0;font-size:14px;line-height:1.5;color:#4b5563">${escapeHtml(text.footer)}</p>
</td></tr></table>
</td></tr></table>
</body></html>`;
  return { subject: text.subject, text: plain, html };
}

export const TEMPLATE_NAMES = Object.keys(ES) as TemplateName[];
