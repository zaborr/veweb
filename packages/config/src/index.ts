import { z } from 'zod';

const empty = (value: unknown) => (value === '' ? undefined : value);
const optionalText = z.preprocess(empty, z.string().optional());
const optionalUrl = z.preprocess(empty, z.url().optional());

const base64Key = z.preprocess(
  empty,
  z
    .string()
    .refine((value) => Buffer.from(value, 'base64').length === 32, 'must be 32 bytes in base64')
    .optional(),
);

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    PUBLIC_URL: z.url().default('http://localhost:5173'),
    /** The web's onion address (http://….onion), when it is also served through Tor. */
    ONION_URL: optionalUrl,
    /** Name shown in emails and page titles. */
    SITE_NAME: z.string().min(1).max(40).default('veweb'),
    REGISTRATION_MODE: z.enum(['open', 'invite']).default('invite'),

    DATABASE_URL: z.url().default('postgres://veweb:veweb@localhost:5432/veweb'),
    BOT_DATABASE_URL: optionalUrl,

    DATA_ENCRYPTION_KEY: base64Key,

    ROOT_ADMIN_EMAIL: z.preprocess(empty, z.email().optional()),
    ROOT_ADMIN_PASSWORD_HASH: optionalText,
    ROOT_ADMIN_TOTP_SECRET: z.preprocess(
      empty,
      z
        .string()
        .regex(/^[A-Z2-7]{16,}=*$/, 'must be base32')
        .optional(),
    ),

    MAIL_PROVIDER: z.enum(['smtp', 'brevo']).default('smtp'),
    MAIL_FROM: z.string().min(3).default('veweb <no-reply@localhost>'),
    SMTP_URL: z.url().default('smtp://localhost:1025'),
    BREVO_API_KEY: optionalText,
    MAIL_DAILY_LIMIT: z.coerce.number().int().positive().default(300),

    RPC_ETHEREUM_URL: z.url().default('https://ethereum-rpc.publicnode.com'),
    RPC_BASE_URL: z.url().default('https://mainnet.base.org'),
    RPC_SOLANA_URL: z.url().default('https://api.mainnet-beta.solana.com'),

    UPLOADS_DIR: z.string().min(1).default('./uploads'),
    /** Folder shared with the server's maintenance scripts (deploy/host); unset: no Servidor page. */
    HOST_RUNTIME_DIR: optionalText,
  })
  .superRefine((env, ctx) => {
    const root = [env.ROOT_ADMIN_EMAIL, env.ROOT_ADMIN_PASSWORD_HASH, env.ROOT_ADMIN_TOTP_SECRET];
    if (root.some(Boolean) && !root.every(Boolean)) {
      ctx.addIssue({
        code: 'custom',
        path: ['ROOT_ADMIN_EMAIL'],
        message: 'the root administrator needs email, password hash and TOTP secret together',
      });
    }
    if (env.MAIL_PROVIDER === 'brevo' && !env.BREVO_API_KEY) {
      ctx.addIssue({ code: 'custom', path: ['BREVO_API_KEY'], message: 'required with MAIL_PROVIDER=brevo' });
    }
    if (env.NODE_ENV === 'production') {
      if (!env.DATA_ENCRYPTION_KEY) {
        ctx.addIssue({ code: 'custom', path: ['DATA_ENCRYPTION_KEY'], message: 'required in production' });
      }
      if (!env.PUBLIC_URL.startsWith('https://')) {
        ctx.addIssue({ code: 'custom', path: ['PUBLIC_URL'], message: 'must be https in production' });
      }
    }
  });

export type Config = z.infer<typeof schema>;

/**
 * Reads the settings once. A bad value stops the process at start with every
 * problem listed, instead of failing later in the middle of a request.
 */
export function loadConfig(source: Record<string, string | undefined> = process.env): Config {
  const result = schema.safeParse(source);
  if (!result.success) {
    const lines = result.error.issues.map(
      (issue) => `  ${issue.path.join('.') || '(env)'}: ${issue.message}`,
    );
    throw new Error(`Invalid configuration:\n${lines.join('\n')}`);
  }
  return result.data;
}
