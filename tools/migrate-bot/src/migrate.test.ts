import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  accessEntries,
  accounts,
  createDb,
  createPool,
  files,
  gbAdmins,
  gbs,
  orderItems,
  orders,
  paymentMethods,
  payments,
  platformSettings,
  priceTiers,
  productVariants,
  products,
  testingEntries,
  testingReports,
  testings,
  usedTxHashes,
} from '@veweb/db';
import { asc, eq } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readBot } from './source';
import { chainOf, hashKeys, NEVER_CANCEL_HOURS, planMigration, SINGLE_VARIANT } from './transform';
import { applyGb, onlyGb } from './single';
import { applyPlan } from './write';

const url = process.env.TEST_DATABASE_URL;

/** The bot's tables, reduced to the columns the copy reads. */
const BOT_SCHEMA = `
drop schema if exists bot_src cascade;
create schema bot_src;
set search_path = bot_src;
create table users (telegram_id bigint primary key, first_name text not null, username text,
  language_code text, preferred_lang text, created_at timestamptz not null default now());
create table web_admins (id serial primary key, username text not null unique, role text not null,
  telegram_id bigint unique, password_hash text not null, created_at timestamptz not null default now());
create table shops (id uuid primary key, slug text not null, name text not null, description text not null default '',
  name_en text, description_en text,
  is_visible boolean not null default true, vip_only boolean not null default false, closed_at timestamptz,
  closes_at timestamptz, vip_club jsonb not null default '{}', blacklist jsonb not null default '{}',
  admin_ids jsonb not null default '[]', owner_ids jsonb not null default '[]', payment_setup jsonb,
  currency text not null default 'USDC', disclaimer text, disclaimer_version int not null default 0,
  auto_cancel_hours int not null default 48, shipping_zones jsonb not null default '[]',
  sort_order int not null default 0, created_at timestamptz not null default now());
create table categories (id uuid primary key, shop_id uuid not null, title text not null, sort_order int not null default 0);
create table products (id uuid primary key, shop_id uuid not null, category_id uuid, title text not null,
  title_en text, description_en text,
  description text not null default '', price int not null, image_url text, stock int, is_active boolean not null default true,
  vip_only boolean not null default false, kind text not null default 'sale', price_tiers jsonb not null default '[]',
  created_at timestamptz not null default now());
create table product_variants (id uuid primary key, product_id uuid not null, option_values jsonb not null, price int,
  stock int, is_active boolean not null default true, sort_order int not null default 0);
create type order_status as enum ('pending','awaiting_payment','paid','cancelled','shipped','fulfilled');
create table orders (id uuid primary key, shop_id uuid not null, user_id bigint, status order_status not null,
  total int not null, fee int not null default 0, shipping int not null default 0, testing int not null default 0,
  shipping_zone_name text, currency text not null, payment_network text, payment_tx_hash text, payment_method_id text,
  amount_submitted int not null default 0, tracking_number text, carrier text, amount_paid int not null default 0,
  payment_log jsonb not null default '[]', closed_at timestamptz, anonymized_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table order_items (id uuid primary key default gen_random_uuid(), order_id uuid not null, product_id uuid not null,
  title text not null, title_en text, variant_id uuid, variant_label text, unit_price int not null, quantity int not null, subtotal int not null);
create table testings (id uuid primary key, shop_id uuid not null, product_id uuid not null, lab text not null,
  contribution int not null, fee_mode text not null, tiers jsonb not null, status text not null default 'open', draw jsonb,
  report jsonb, created_at timestamptz not null default now());
create table testing_entries (id uuid primary key default gen_random_uuid(), testing_id uuid not null, order_id uuid not null,
  user_id bigint, amount int not null, extra int not null default 0, volunteer boolean not null default false,
  created_at timestamptz not null default now());
create table testing_reports (id uuid primary key, testing_id uuid not null, shop_id uuid not null, mime text, data bytea,
  created_at timestamptz not null default now());
create table images (id uuid primary key, shop_id uuid not null, mime text not null, data bytea not null,
  created_at timestamptz not null default now());
create table disclaimer_acceptances (shop_id uuid not null, user_id bigint not null, version int not null,
  accepted_at timestamptz not null default now());
create table platform_settings (id int primary key, address_retention_days int not null, vip_club jsonb not null,
  blacklist jsonb not null, member_club jsonb not null, supervisor_ids jsonb not null, web_banner text,
  private_mode boolean not null);
`;

const SHOP = '11111111-1111-4111-8111-111111111111';
const CLOSED_SHOP = '22222222-2222-4222-8222-222222222222';
const CAT = '33333333-3333-4333-8333-333333333333';
const SIMPLE = '44444444-4444-4444-8444-444444444444';
const WITH_VARIANTS = '55555555-5555-4555-8555-555555555555';
const DONATION = '66666666-6666-4666-8666-666666666666';
const RED = '77777777-7777-4777-8777-777777777777';
const BLUE = '88888888-8888-4888-8888-888888888888';
const IMAGE = '99999999-9999-4999-8999-999999999999';
const PAID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const REVIEW = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CANCELLED = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const TESTING = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const REPORT = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const PAID_HASH = '0xABCDEF0000000000000000000000000000000000000000000000000000000001';
const REVIEW_HASH = '0x' + 'b'.repeat(64);
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const PDF = Buffer.from('%PDF-1.4 report');

async function seedBot(client: pg.ClientBase) {
  await client.query(BOT_SCHEMA);
  await client.query(`insert into users (telegram_id, first_name, username, language_code, preferred_lang) values
    (100, 'Ana', 'AnaGB', 'es', 'it'), (200, 'Luis', null, 'pt-BR', null), (300, 'Admin', 'organizer', null, null),
    (400, 'Vip', 'vipper', 'de', null)`);
  await client.query(`insert into web_admins (username, role, telegram_id, password_hash) values
    ('Root', 'platform', null, 'c2FsdA==:aGFzaA=='), ('ana', 'linked', 100, 'c2FsdDI=:aGFzaDI=')`);
  const setup = {
    evmAddress: '0x' + '1'.repeat(40),
    solanaAddress: null,
    accepted: [
      { chain: 'base', token: 'USDC' },
      { chain: 'solana', token: 'USDC' },
    ],
    manual: [{ id: 'bizum', name: 'Bizum', instructions: 'Al 600…', isActive: true }],
  };
  await client.query(
    `insert into shops (id, slug, name, vip_club, blacklist, admin_ids, owner_ids, payment_setup, currency, disclaimer,
       disclaimer_version, auto_cancel_hours, shipping_zones, closed_at, sort_order) values
     ($1, 'Mi GB!', 'Mi GB', $3, $4, '[300]', '[300, 999]', $5, 'EURC', 'Acepta', 2, 0, $6, null, 0),
     ($2, 'mi-gb', 'Otro', '{}', '{}', '[]', '[]', null, 'USDC', null, 0, 48, '[]', now(), 1)`,
    [
      SHOP,
      CLOSED_SHOP,
      JSON.stringify({ groups: [{ id: 1 }], userIds: [400], usernames: ['ghost'] }),
      JSON.stringify({ userIds: [200] }),
      JSON.stringify(setup),
      JSON.stringify([{ id: 'es', name: 'España', price: 500, freeFrom: 10000, isActive: true }]),
    ],
  );
  await client.query(`insert into categories (id, shop_id, title, sort_order) values ($1, $2, 'Viales', 1)`, [
    CAT,
    SHOP,
  ]);
  await client.query(
    `insert into products (id, shop_id, category_id, title, price, image_url, stock, kind, price_tiers, created_at) values
     ($1, $4, $5, 'Simple', 1000, 'https://bot.example/api/images/${IMAGE}', 7, 'sale', $6, now() - interval '3 days'),
     ($2, $4, null, 'Colores', 2000, null, null, 'sale', '[]', now() - interval '2 days'),
     ($3, $4, null, 'Donación', 1, null, null, 'donation', '[]', now() - interval '1 day')`,
    [SIMPLE, WITH_VARIANTS, DONATION, SHOP, CAT, JSON.stringify([{ minQty: 5, price: 900 }])],
  );
  await client.query(
    `insert into product_variants (id, product_id, option_values, price, stock, sort_order) values
     ($1, $3, '["Rojo"]', null, 3, 0), ($2, $3, '["Azul"]', 2500, -1, 1)`,
    [RED, BLUE, WITH_VARIANTS],
  );
  await client.query(`insert into images (id, shop_id, mime, data) values ($1, $2, 'image/png', $3)`, [
    IMAGE,
    SHOP,
    PNG,
  ]);
  await client.query(
    `insert into orders (id, shop_id, user_id, status, total, fee, shipping, testing, currency, amount_paid, payment_log,
       payment_tx_hash, payment_method_id, amount_submitted, carrier, tracking_number, created_at) values
     ($1, $4, 100, 'shipped', 3800, 300, 500, 0, 'EURC', 3800, $5, null, null, 0, 'GLS', 'X1', now() - interval '3 days'),
     ($2, $4, 200, 'awaiting_payment', 2500, 0, 0, 500, 'EURC', 0, '[]', $6, 'usdc-base', 2500, null, null, now() - interval '2 days'),
     ($3, $4, null, 'cancelled', 1000, 0, 0, 0, 'EURC', 0, '[]', null, null, 0, null, null, now() - interval '1 day')`,
    [
      PAID,
      REVIEW,
      CANCELLED,
      SHOP,
      JSON.stringify([
        {
          type: 'payment',
          amount: 3800,
          network: 'USDC · Base',
          txHash: PAID_HASH,
          at: '2026-11-01T10:00:00Z',
        },
        { type: 'refund', amount: 100, network: null, txHash: null, at: '2026-11-02T10:00:00Z' },
      ]),
      REVIEW_HASH,
    ],
  );
  await client.query(
    `insert into order_items (order_id, product_id, title, variant_id, variant_label, unit_price, quantity, subtotal) values
     ($1, $3, 'Simple', null, null, 1000, 3, 3000),
     ($2, $4, 'Colores', $5, 'Azul', 2000, 1, 2000)`,
    [PAID, REVIEW, SIMPLE, WITH_VARIANTS, BLUE],
  );
  await client.query(
    `insert into testings (id, shop_id, product_id, lab, contribution, fee_mode, tiers, status, draw) values
     ($1, $2, $3, 'Janoshik', 500, 'optional', $4, 'closed', $5)`,
    [
      TESTING,
      SHOP,
      SIMPLE,
      JSON.stringify([{ name: 'Pureza', cost: 15000 }]),
      JSON.stringify({ hash: '00000abc', drawnAt: '2026-11-03T00:00:00Z' }),
    ],
  );
  await client.query(
    `insert into testing_entries (testing_id, order_id, user_id, amount, extra, volunteer) values
     ($1, $2, 200, 500, 0, true)`,
    [TESTING, REVIEW],
  );
  await client.query(
    `insert into testing_reports (id, testing_id, shop_id, mime, data) values ($1, $2, $3, 'application/pdf', $4)`,
    [REPORT, TESTING, SHOP, PDF],
  );
  await client.query(`insert into disclaimer_acceptances (shop_id, user_id, version) values ($1, 100, 2)`, [
    SHOP,
  ]);
  await client.query(
    `insert into platform_settings values (1, 45, '{"userIds":[100]}', '{}', '{}', '[]', 'Usad la web', false)`,
  );
}

describe('chain and hash helpers', () => {
  it('reads the chain from the bot labels', () => {
    expect(chainOf('USDC · Base')).toBe('base');
    expect(chainOf(null, 'usdc-solana')).toBe('solana');
    expect(chainOf('Ethereum')).toBe('ethereum');
    expect(chainOf('Bizum')).toBeNull();
  });

  it('blocks an EVM hash on both EVM chains when the chain is unknown', () => {
    expect(hashKeys(null, '0x' + 'A'.repeat(64)).map((k) => k.chain)).toEqual(['base', 'ethereum']);
    expect(hashKeys('base', '0x' + 'A'.repeat(64))).toEqual([{ chain: 'base', hash: '0x' + 'a'.repeat(64) }]);
    expect(hashKeys(null, 'not a hash')).toEqual([]);
  });
});

describe.skipIf(!url)('copy from the bot', () => {
  const pool = createPool(url ?? '', 2);
  const db = createDb(pool);
  const botPool = new pg.Pool({ connectionString: url, options: '-c search_path=bot_src', max: 1 });
  let uploads = '';

  beforeAll(async () => {
    const client = await pool.connect();
    try {
      await seedBot(client);
    } finally {
      // The connection goes back to the pool: veweb's tables again.
      await client.query('reset search_path');
      client.release();
    }
  });

  beforeEach(async () => {
    await pool.query('truncate accounts, gbs, files restart identity cascade');
    uploads = await mkdtemp(join(tmpdir(), 'veweb-migrate-'));
  });

  afterEach(async () => {
    await rm(uploads, { recursive: true, force: true });
  });

  afterAll(async () => {
    await pool.query('drop schema if exists bot_src cascade');
    await Promise.all([pool.end(), botPool.end()]);
  });

  async function migrate() {
    const plan = planMigration(await readBot(botPool), new Date());
    await applyPlan(db, plan, uploads);
    return plan;
  }

  it('makes claimable accounts, superadmins and GB teams', async () => {
    await migrate();
    const all = await db.select().from(accounts);
    expect(all.map((a) => a.legacyUsername).sort()).toEqual([
      '@organizer',
      '@vipper',
      'ana',
      'root',
      'tg:200',
    ]);
    expect(all.every((a) => a.status === 'claimable' && a.email === null)).toBe(true);
    expect(all.find((a) => a.legacyUsername === 'root')?.isSuperadmin).toBe(true);
    expect(all.find((a) => a.legacyUsername === 'ana')?.passwordHash).toBe('c2FsdDI=:aGFzaDI=');
    // The bot's language: chosen there, else Telegram's, else English.
    expect(all.find((a) => a.legacyUsername === 'ana')?.language).toBe('it');
    expect(all.find((a) => a.legacyUsername === 'tg:200')?.language).toBe('pt');
    expect(all.find((a) => a.legacyUsername === '@vipper')?.language).toBe('en');
    expect(all.find((a) => a.legacyUsername === 'root')?.language).toBe('es');

    const [gb] = await db.select().from(gbs).where(eq(gbs.name, 'Mi GB'));
    expect(gb).toMatchObject({ slug: 'mi-gb', currency: 'EUR', status: 'open', termsVersion: 2 });
    expect(gb?.autoCancelHours).toBe(NEVER_CANCEL_HOURS);
    const [other] = await db.select().from(gbs).where(eq(gbs.name, 'Otro'));
    expect(other).toMatchObject({ slug: 'mi-gb-2', status: 'closed' });

    const team = await db.select().from(gbAdmins).where(eq(gbAdmins.gbId, gb!.id));
    expect(team).toHaveLength(1);
    const lists = await db.select().from(accessEntries);
    expect(lists.map((l) => `${l.kind}:${l.gbId ? 'gb' : 'all'}`).sort()).toEqual([
      'blocked:gb',
      'vip:all',
      'vip:gb',
    ]);
  });

  it('copies the catalogue, its image, shipping and payment methods', async () => {
    await migrate();
    const names = (await db.select().from(products).orderBy(asc(products.position))).map((p) => p.name);
    expect(names).toEqual(['Simple', 'Colores']);
    const variants = await db.select().from(productVariants).orderBy(asc(productVariants.priceCents));
    expect(variants.map((v) => [v.name, v.priceCents, v.stock])).toEqual([
      [SINGLE_VARIANT, 1000, 7],
      ['Rojo', 2000, 3],
      ['Azul', 2500, 0],
    ]);
    const tiers = await db.select().from(priceTiers);
    expect(tiers.map((t) => [t.minQuantity, t.unitPriceCents])).toEqual([[5, 900]]);

    const [image] = await db.select().from(files).where(eq(files.kind, 'image'));
    expect(image?.mime).toBe('image/png');
    expect(await readFile(join(uploads, image!.storageKey))).toEqual(PNG);

    const methods = await db.select().from(paymentMethods).orderBy(asc(paymentMethods.position));
    // Solana is accepted in the bot but has no address: not offered.
    expect(methods.map((m) => m.kind + ':' + (m.chain ?? m.name))).toEqual(['crypto:base', 'manual:Bizum']);
  });

  it('copies orders without addresses, their payments and blocks the hashes', async () => {
    await migrate();
    const all = await db.select().from(orders).orderBy(asc(orders.number));
    expect(all.map((o) => o.status)).toEqual(['shipped', 'payment_review', 'cancelled']);
    expect(all.every((o) => o.legacy && o.addressData === null)).toBe(true);
    expect(all[0]).toMatchObject({
      itemsCents: 3300,
      shippingCents: 500,
      totalCents: 3800,
      paidCents: 3800,
      tracking: 'GLS · X1',
    });

    const lines = await db.select().from(orderItems).where(eq(orderItems.orderId, all[0]!.id));
    expect(lines.map((l) => [l.productName, l.lineCents])).toEqual([
      ['Simple', 3000],
      ['Gastos de gestión', 300],
    ]);
    const review = await db.select().from(orderItems).where(eq(orderItems.orderId, all[1]!.id));
    // The testing fee was part of the total: it gets its own line.
    expect(review.map((l) => [l.productName, l.lineCents])).toEqual([
      ['Colores', 2000],
      ['Testing de laboratorio', 500],
    ]);

    const pays = await db.select().from(payments).orderBy(asc(payments.createdAt));
    expect(pays.map((p) => [p.check, p.decision, p.txHash])).toEqual([
      ['ok', 'accepted', PAID_HASH.toLowerCase()],
      ['pending', null, REVIEW_HASH],
    ]);
    expect(pays[1]?.methodId).not.toBeNull();
    const hashes = await db.select().from(usedTxHashes);
    expect(hashes.map((h) => `${h.chain}:${h.hash}`).sort()).toEqual(
      [`base:${PAID_HASH.toLowerCase()}`, `base:${REVIEW_HASH}`].sort(),
    );
  });

  it('copies testings, entries and the kept report', async () => {
    await migrate();
    const [testing] = await db.select().from(testings);
    expect(testing).toMatchObject({
      title: 'Simple · Janoshik',
      status: 'reported',
      feeMode: 'optional',
      feeCents: 500,
    });
    expect(testing?.tiers).toEqual([{ name: 'Pureza', costCents: 15000 }]);
    expect(testing?.description).toContain('00000abc');
    expect(await db.select().from(testingEntries)).toHaveLength(1);
    const [report] = await db.select().from(testingReports);
    const [file] = await db.select().from(files).where(eq(files.id, report!.fileId));
    expect(await readFile(join(uploads, file!.storageKey))).toEqual(PDF);
    const [settings] = await db.select().from(platformSettings);
    expect(settings).toMatchObject({ banner: 'Usad la web', retentionDays: 45 });
  });

  it('copies one GB into a veweb in use, reusing the accounts already there', async () => {
    await migrate();
    const before = await db.select().from(accounts);
    const part = onlyGb(planMigration(await readBot(botPool), new Date()), 'mi-gb');
    // Already there from the first copy: only replaced when asked.
    await expect(applyGb(db, part, uploads, false)).rejects.toThrow(/--replace/);
    const done = await applyGb(
      db,
      onlyGb(planMigration(await readBot(botPool), new Date()), 'mi-gb'),
      uploads,
      true,
    );
    expect(done).toMatchObject({ created: 0, replaced: true });
    expect((await db.select().from(accounts)).length).toBe(before.length);
    const all = await db.select().from(gbs).orderBy(asc(gbs.name));
    expect(all.map((g) => g.slug)).toEqual(['mi-gb', 'mi-gb-2']);
    // Its orders are there once, pointing to the same accounts.
    const [gb] = all;
    const theirs = await db.select().from(orders).where(eq(orders.gbId, gb!.id));
    expect(theirs.length).toBeGreaterThan(0);
    const ids = new Set(before.map((a) => a.id));
    expect(theirs.every((o) => !o.accountId || ids.has(o.accountId))).toBe(true);
    expect(() => onlyGb(part, 'nope')).toThrow(/Its GBs/);
  });

  it('refuses to copy twice', async () => {
    await migrate();
    await expect(migrate()).rejects.toThrow(/empty site/);
  });

  it('reports what it could not copy', async () => {
    const plan = planMigration(await readBot(botPool), new Date());
    const text = plan.notes.join('\n');
    expect(text).toContain('@usernames never seen (ghost)');
    expect(text).toContain('Telegram groups');
    expect(text).toContain('GB team member who never opened the bot');
    expect(text).toContain('hidden testing products');
  });
});
