import { describe, expect, it } from 'vitest';
import { loadConfig } from './index';

const key = Buffer.alloc(32, 7).toString('base64');

describe('loadConfig', () => {
  it('fills in development defaults', () => {
    const config = loadConfig({});
    expect(config.REGISTRATION_MODE).toBe('invite');
    expect(config.MAIL_PROVIDER).toBe('smtp');
    expect(config.MAIL_DAILY_LIMIT).toBe(300);
    expect(config.BOT_DATABASE_URL).toBeUndefined();
  });

  it('treats empty values as missing', () => {
    expect(loadConfig({ BOT_DATABASE_URL: '', ROOT_ADMIN_EMAIL: '' }).ROOT_ADMIN_EMAIL).toBeUndefined();
  });

  it('asks for the whole root administrator or none of it', () => {
    expect(() => loadConfig({ ROOT_ADMIN_EMAIL: 'root@example.com' })).toThrow(/root administrator/);
    const config = loadConfig({
      ROOT_ADMIN_EMAIL: 'root@example.com',
      ROOT_ADMIN_PASSWORD_HASH: '$argon2id$v=19$m=19456,t=2,p=1$abc$def',
      ROOT_ADMIN_TOTP_SECRET: 'JBSWY3DPEHPK3PXP',
    });
    expect(config.ROOT_ADMIN_EMAIL).toBe('root@example.com');
  });

  it('checks the encryption key size', () => {
    expect(() => loadConfig({ DATA_ENCRYPTION_KEY: 'c2hvcnQ=' })).toThrow(/32 bytes/);
    expect(loadConfig({ DATA_ENCRYPTION_KEY: key }).DATA_ENCRYPTION_KEY).toBe(key);
  });

  it('is strict in production', () => {
    expect(() => loadConfig({ NODE_ENV: 'production', PUBLIC_URL: 'http://x.example' })).toThrow(
      /DATA_ENCRYPTION_KEY[\s\S]*PUBLIC_URL/,
    );
    expect(
      loadConfig({ NODE_ENV: 'production', PUBLIC_URL: 'https://x.example', DATA_ENCRYPTION_KEY: key })
        .NODE_ENV,
    ).toBe('production');
  });

  it('needs the Brevo key when Brevo sends', () => {
    expect(() => loadConfig({ MAIL_PROVIDER: 'brevo' })).toThrow(/BREVO_API_KEY/);
  });
});
