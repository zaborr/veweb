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

const NOT_YOU = 'Si no has sido tú, puedes ignorar este correo.';

const TEXTS: Record<TemplateName, (site: string) => Text> = {
  verify_email: (site) => ({
    subject: 'Confirma tu correo',
    lines: [`Para terminar de crear tu cuenta en ${site}, confirma que este correo es tuyo.`],
    button: 'Confirmar mi correo',
    usesLink: true,
    footer: `El enlace sirve una vez y caduca en 24 horas. ${NOT_YOU}`,
  }),
  reset_password: (site) => ({
    subject: 'Cambia tu contraseña',
    lines: [
      `Alguien ha pedido cambiar la contraseña de tu cuenta en ${site}.`,
      'Pulsa el botón para elegir una nueva.',
    ],
    button: 'Elegir una contraseña nueva',
    usesLink: true,
    footer: `El enlace sirve una vez y caduca en 1 hora. ${NOT_YOU}`,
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

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The subject, plain text and HTML of an email, in Spanish. */
export function renderEmail(
  template: TemplateName,
  params: Record<string, string>,
  site: { name: string; url: string },
): RenderedEmail {
  const text = TEXTS[template](site.name);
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
  const html = `<!doctype html><html lang="es"><body style="margin:0;padding:24px;background:#f4f6f8;font-family:system-ui,-apple-system,'Segoe UI',sans-serif">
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

export const TEMPLATE_NAMES = Object.keys(TEXTS) as TemplateName[];
