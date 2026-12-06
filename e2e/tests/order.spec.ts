import { createHmac } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';

/**
 * The main path, as people use it: someone opens an account, buys, says they
 * paid; the administrator confirms the payment and ships; the customer sees
 * it. Runs once on a phone and once on a desktop.
 */

const PASSWORD = 'tortuga-verde-lampara';
const ROOT_EMAIL = process.env.ROOT_ADMIN_EMAIL ?? '';
const ROOT_PASSWORD = process.env.E2E_ROOT_PASSWORD ?? '';
const ROOT_TOTP = process.env.ROOT_ADMIN_TOTP_SECRET ?? '';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
test.afterAll(() => pool.end());

/** The link of the last email of a kind sent to someone (the worker is not running). */
async function emailLink(to: string, template: string): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const { rows } = await pool.query<{ link: string }>(
      `select params->>'link' as link from email_outbox where to_email = $1 and template = $2 order by id desc limit 1`,
      [to, template],
    );
    if (rows[0]?.link) return new URL(rows[0].link).pathname + new URL(rows[0].link).search;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`No ${template} email for ${to}`);
}

async function gbId(): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(`select id from gbs where slug = 'gb-de-prueba'`);
  return rows[0]!.id;
}

function base32(text: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of text.replace(/=+$/, '')) bits += alphabet.indexOf(char).toString(2).padStart(5, '0');
  const bytes = bits.match(/.{8}/g) ?? [];
  return Buffer.from(bytes.map((b) => parseInt(b, 2)));
}

/** RFC 6238 code for a 30-second step. */
function totp(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', base32(secret)).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** A code from a step not used before: each code works only once. */
async function freshTotp(): Promise<string> {
  const now = Date.now();
  await new Promise((r) => setTimeout(r, 30_000 - (now % 30_000) + 200));
  return totp(ROOT_TOTP, Math.floor(Date.now() / 30_000));
}

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/entrar');
  await page.getByLabel('Correo electrónico').fill(email);
  await page.getByLabel('Contraseña').fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
}

test('a customer buys and pays; the administrator confirms and ships', async ({ browser }, info) => {
  test.setTimeout(120_000);
  const email = `cliente-${info.project.name}@example.com`;
  const customer = await (await browser.newContext(info.project.use)).newPage();

  // Open an account and confirm the email.
  await customer.goto('/alta');
  await customer.getByLabel('Correo electrónico').fill(email);
  await customer.getByLabel('Contraseña').fill(PASSWORD);
  await customer.getByRole('button', { name: 'Crear cuenta' }).click();
  await expect(customer).not.toHaveURL(/\/alta/);
  await customer.goto(await emailLink(email, 'verify_email'));
  await customer.goto('/');

  // Choose two units and order.
  await customer.getByRole('link', { name: /GB de prueba/ }).click();
  const stepper = customer.getByRole('group', { name: 'unidades de Caja azul Grande' });
  await stepper.getByRole('button', { name: 'Añadir uno' }).click();
  await expect(customer.getByRole('link', { name: /Ver carrito · 1 unidad/ })).toBeVisible();
  await stepper.getByRole('button', { name: 'Añadir uno' }).click();
  await customer.getByRole('link', { name: /Ver carrito · 2 unidades/ }).click();

  await expect(customer.getByRole('heading', { name: 'Revisa tu pedido' })).toBeVisible();
  await customer.getByRole('button', { name: /Añadir la dirección de envío/ }).click();
  await customer.getByLabel('Nombre y apellidos').fill('Ana Pruebas');
  await customer.getByLabel('Calle, número, piso').fill('Calle Mayor 1, 2º');
  await customer.getByLabel('Código postal').fill('28013');
  await customer.getByLabel('Ciudad').fill('Madrid');
  await customer.getByLabel('Teléfono').fill('+34600111222');
  await customer.getByRole('button', { name: 'Guardar dirección' }).click();
  await customer.getByLabel('He leído y acepto las condiciones de este GB.').check();
  await customer.getByRole('button', { name: /Confirmar pedido/ }).click();

  // Pay by Bizum and say so.
  await expect(customer).toHaveURL(/\/pedidos\/[^/]+\/pagar$/);
  const orderId = customer.url().split('/').at(-2)!;
  await customer.getByText('Bizum', { exact: true }).click();
  await customer.getByRole('button', { name: 'Ya he pagado' }).click();
  await expect(customer.getByText('Estamos comprobando tu pago')).toBeVisible();

  // The administrator signs in with the app code, confirms and ships.
  const admin = await (await browser.newContext(info.project.use)).newPage();
  await signIn(admin, ROOT_EMAIL, ROOT_PASSWORD);
  await expect(admin).toHaveURL(/\/codigo/);
  await admin.getByLabel('Código').fill(await freshTotp());
  await admin.getByRole('button', { name: 'Continuar' }).click();
  // Straight in, without reloading: the session holds after the code.
  await expect(admin.getByRole('heading', { name: 'Tus GB' })).toBeVisible();
  await admin.getByRole('link', { name: 'Cuenta' }).first().click();
  await admin.getByRole('link', { name: 'Ir a la administración' }).click();
  await expect(admin.getByRole('heading', { name: 'Mis GB' })).toBeVisible();

  // Every section of the GB opens (each is its own route).
  const gb = await gbId();
  for (const section of [
    'productos',
    'pedidos',
    'pagos',
    'envio-y-pagos',
    'testings',
    'mensajes',
    'listas',
  ]) {
    await admin.goto(`/staff/gb/${gb}/${section}`);
    await expect(admin.getByRole('heading', { name: 'GB de prueba' })).toBeVisible();
  }
  await expect(admin.getByText('Something went wrong')).toHaveCount(0);

  await admin.goto(`/staff/gb/${gb}/pedido/${orderId}`);
  await admin.getByRole('button', { name: 'Confirmar pago' }).click();
  await admin.getByRole('button', { name: 'Marcar como enviado' }).click();
  await expect(admin.getByText('Enviado').first()).toBeVisible();

  // The customer sees it, and has a message.
  await customer.goto(`/pedidos/${orderId}`);
  await expect(customer.getByText('Tu pedido está de camino.')).toBeVisible();
  await customer.goto('/buzon');
  await expect(customer.getByRole('heading', { name: 'Mensajes' })).toBeVisible();
  await expect(customer.locator('main strong').first()).toBeVisible();
});

test('writes from another site are refused', async ({ request }) => {
  const res = await request.get('/api/health');
  expect(res.ok()).toBe(true);
  // Writes without our header are refused (CSRF).
  const forged = await request.post('/api/auth/signin', {
    data: { identifier: 'x@example.com', password: 'nope' },
    headers: { origin: 'https://evil.example' },
  });
  expect(forged.status()).toBe(403);
});
