import nodemailer from 'nodemailer';
import type { RenderedEmail } from './templates';

/** Sends one email. Throws on failure; the worker retries later. */
export interface MailTransport {
  send(to: string, email: RenderedEmail): Promise<void>;
}

export function smtpTransport(url: string, from: string): MailTransport {
  const transporter = nodemailer.createTransport(url);
  return {
    async send(to, email) {
      await transporter.sendMail({ from, to, subject: email.subject, text: email.text, html: email.html });
    },
  };
}

/** "Name <address>" → its parts, as Brevo wants them. */
export function parseFrom(from: string): { name?: string; email: string } {
  const match = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(from);
  if (!match) return { email: from.trim() };
  const [, name, email = ''] = match;
  return name ? { name, email: email.trim() } : { email: email.trim() };
}

export function brevoTransport(apiKey: string, from: string, fetchImpl: typeof fetch = fetch): MailTransport {
  const sender = parseFrom(from);
  return {
    async send(to, email) {
      const res = await fetchImpl('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          sender,
          to: [{ email: to }],
          subject: email.subject,
          textContent: email.text,
          htmlContent: email.html,
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`Brevo answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
    },
  };
}
