import { describe, expect, it, vi } from 'vitest';
import { MAIL_LANGS, renderEmail, TEMPLATE_NAMES } from './templates';
import { brevoTransport, parseFrom } from './transport';

const site = { name: 'veweb', url: 'https://veweb.example' };

describe('renderEmail', () => {
  it('puts the one-time link behind the button', () => {
    const email = renderEmail('verify_email', { link: 'https://veweb.example/verificar?codigo=abc' }, site);
    expect(email.subject).toBe('Confirma tu correo');
    expect(email.text).toContain('Confirmar mi correo: https://veweb.example/verificar?codigo=abc');
    expect(email.html).toContain('href="https://veweb.example/verificar?codigo=abc"');
  });

  it('sends news emails to the site, whatever parameters are passed', () => {
    const email = renderEmail('news', { order: '#1042', amount: '222,00 $', product: 'Producto A' }, site);
    expect(email.subject).toBe('Tienes una novedad en veweb');
    for (const leak of ['1042', '222', 'Producto']) {
      expect(email.text).not.toContain(leak);
      expect(email.html).not.toContain(leak);
    }
    expect(email.html).toContain('href="https://veweb.example"');
  });

  it('carries no data in any template or language', () => {
    for (const lang of MAIL_LANGS) {
      for (const name of TEMPLATE_NAMES) {
        const email = renderEmail(
          name,
          { link: 'https://veweb.example/x?codigo=1', secret: 'ZZTOPSECRETZZ' },
          site,
          lang,
        );
        expect(email.text + email.html + email.subject).not.toContain('ZZTOPSECRETZZ');
        expect(email.html).toContain(`lang="${lang}"`);
      }
    }
  });

  it('writes in the language asked for', () => {
    const link = { link: 'https://veweb.example/x' };
    expect(renderEmail('verify_email', link, site, 'en').subject).toBe('Confirm your email');
    expect(renderEmail('verify_email', link, site, 'it').subject).toBe('Conferma la tua email');
    expect(renderEmail('verify_email', link, site, 'pt').subject).toBe('Confirma o teu email');
    expect(renderEmail('verify_email', link, site).subject).toBe('Confirma tu correo');
  });

  it('refuses a link outside the site', () => {
    expect(() => renderEmail('reset_password', { link: 'https://evil.example/x' }, site)).toThrow(/outside/);
    expect(() => renderEmail('verify_email', {}, site)).toThrow(/needs/);
  });

  it('escapes the site name in HTML', () => {
    const email = renderEmail('news', {}, { name: 'A&B <GB>', url: 'https://veweb.example' });
    expect(email.html).toContain('A&amp;B &lt;GB&gt;');
  });
});

describe('transports', () => {
  it('reads a From header', () => {
    expect(parseFrom('veweb <no-reply@veweb.example>')).toEqual({
      name: 'veweb',
      email: 'no-reply@veweb.example',
    });
    expect(parseFrom('no-reply@veweb.example')).toEqual({ email: 'no-reply@veweb.example' });
  });

  it('posts to Brevo and fails on an error answer', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 201 }));
    const transport = brevoTransport(
      'key',
      'veweb <no-reply@veweb.example>',
      fetchMock as unknown as typeof fetch,
    );
    await transport.send('ana@example.com', { subject: 's', text: 't', html: 'h' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(JSON.parse(String(init.body))).toMatchObject({ to: [{ email: 'ana@example.com' }], subject: 's' });

    const failing = brevoTransport(
      'key',
      'x@y.z',
      (async () => new Response('nope', { status: 401 })) as typeof fetch,
    );
    await expect(failing.send('ana@example.com', { subject: 's', text: 't', html: 'h' })).rejects.toThrow(
      /401/,
    );
  });
});
