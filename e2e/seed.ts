import {
  createDb,
  createPool,
  gbs,
  paymentMethods,
  platformSettings,
  products,
  productVariants,
  runMigrations,
  shippingZones,
} from '@veweb/db';
import { eq } from 'drizzle-orm';

/**
 * A fresh database for the browser tests: open registration and one open GB
 * with a product, a shipping zone and a manual payment method. The root
 * administrator comes from the API's environment.
 *
 *   DATABASE_URL=… npm run seed --workspace @veweb/e2e
 */
const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');

const pool = createPool(url, 1);
await pool.query(
  'drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public',
);
await runMigrations(url);
const db = createDb(pool);

await db.update(platformSettings).set({ registrationMode: 'open' }).where(eq(platformSettings.id, 1));
const [gb] = await db
  .insert(gbs)
  .values({
    slug: 'gb-de-prueba',
    name: 'GB de prueba',
    description: 'Para las pruebas en el navegador.',
    status: 'open',
    currency: 'EUR',
    terms: 'Se envía cuando llegue el material.',
  })
  .returning();
if (!gb) throw new Error('GB not created');
const [product] = await db.insert(products).values({ gbId: gb.id, name: 'Caja azul' }).returning();
await db
  .insert(productVariants)
  .values({ productId: product!.id, name: 'Grande', priceCents: 2500, stock: 10 });
await db.insert(shippingZones).values({ gbId: gb.id, name: 'España', priceCents: 500 });
await db.insert(paymentMethods).values({
  gbId: gb.id,
  kind: 'manual',
  name: 'Bizum',
  instructions: 'Envía el importe al 600 000 000 con tu número de pedido.',
});
await pool.end();
console.info(`Seeded GB ${gb.id}`);
