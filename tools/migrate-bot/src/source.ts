import type pg from 'pg';

/**
 * What is read from the bot's database. Only the columns the copy needs; the
 * names are the bot's, in camelCase.
 */

export interface VipList {
  groups?: unknown[];
  userIds?: number[];
  usernames?: string[];
}

export interface BotUser {
  telegramId: number;
  firstName: string;
  username: string | null;
  /** The language chosen in the bot, and Telegram's. */
  preferredLang: string | null;
  languageCode: string | null;
  createdAt: Date;
}

export interface BotWebAccount {
  username: string;
  role: string;
  telegramId: number | null;
  passwordHash: string;
  createdAt: Date;
}

export interface BotShop {
  id: string;
  slug: string;
  name: string;
  description: string;
  nameEn: string | null;
  descriptionEn: string | null;
  isVisible: boolean;
  vipOnly: boolean;
  closedAt: Date | null;
  closesAt: Date | null;
  vipClub: VipList;
  blacklist: VipList;
  adminIds: number[];
  ownerIds: number[];
  paymentSetup: {
    evmAddress: string | null;
    solanaAddress: string | null;
    accepted: { chain: string; token: string }[];
    manual?: { id: string; name: string; instructions: string; isActive: boolean }[];
  } | null;
  currency: string;
  disclaimer: string | null;
  disclaimerVersion: number;
  autoCancelHours: number;
  shippingZones: { id: string; name: string; price: number; freeFrom: number | null; isActive: boolean }[];
  sortOrder: number;
  createdAt: Date;
}

export interface BotCategory {
  id: string;
  shopId: string;
  title: string;
  sortOrder: number;
}

export interface BotProduct {
  id: string;
  shopId: string;
  categoryId: string | null;
  title: string;
  description: string;
  titleEn: string | null;
  descriptionEn: string | null;
  price: number;
  imageUrl: string | null;
  stock: number | null;
  isActive: boolean;
  vipOnly: boolean;
  kind: string;
  priceTiers: { minQty: number; price: number }[];
  createdAt: Date;
}

export interface BotVariant {
  id: string;
  productId: string;
  optionValues: string[];
  price: number | null;
  stock: number | null;
  isActive: boolean;
  sortOrder: number;
}

export interface BotPaymentLogEntry {
  type: 'payment' | 'refund';
  amount: number;
  network: string | null;
  txHash: string | null;
  at: string;
}

export interface BotOrder {
  id: string;
  shopId: string;
  userId: number | null;
  status: string;
  total: number;
  fee: number;
  shipping: number;
  testing: number;
  shippingZoneName: string | null;
  currency: string;
  paymentNetwork: string | null;
  paymentTxHash: string | null;
  paymentMethodId: string | null;
  amountSubmitted: number;
  trackingNumber: string | null;
  carrier: string | null;
  amountPaid: number;
  paymentLog: BotPaymentLogEntry[];
  closedAt: Date | null;
  anonymizedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface BotOrderItem {
  orderId: string;
  productId: string;
  title: string;
  titleEn: string | null;
  variantId: string | null;
  variantLabel: string | null;
  unitPrice: number;
  quantity: number;
  subtotal: number;
}

export interface BotTesting {
  id: string;
  shopId: string;
  productId: string;
  lab: string;
  contribution: number;
  feeMode: string;
  tiers: { name: string; cost: number }[];
  status: string;
  draw: { hash: string | null; drawnAt: string | null } | null;
  report: unknown;
  createdAt: Date;
}

export interface BotTestingEntry {
  testingId: string;
  orderId: string;
  userId: number | null;
  amount: number;
  extra: number;
  volunteer: boolean;
  createdAt: Date;
}

export interface BotFile {
  id: string;
  mime: string | null;
  data: Buffer | null;
  createdAt: Date;
}

export interface BotTestingReport extends BotFile {
  testingId: string;
  shopId: string;
}

export interface BotImage extends BotFile {
  shopId: string;
}

export interface BotAcceptance {
  shopId: string;
  userId: number;
  version: number;
  acceptedAt: Date;
}

export interface BotPlatform {
  addressRetentionDays: number;
  vipClub: VipList;
  blacklist: VipList;
  memberClub: VipList;
  supervisorIds: number[];
  webBanner: string | null;
  privateMode: boolean;
}

export interface BotData {
  users: BotUser[];
  webAccounts: BotWebAccount[];
  shops: BotShop[];
  categories: BotCategory[];
  products: BotProduct[];
  variants: BotVariant[];
  orders: BotOrder[];
  orderItems: BotOrderItem[];
  testings: BotTesting[];
  testingEntries: BotTestingEntry[];
  testingReports: BotTestingReport[];
  images: BotImage[];
  acceptances: BotAcceptance[];
  platform: BotPlatform | null;
}

/** Reads everything in one snapshot (a read-only, repeatable-read transaction). */
export async function readBot(pool: pg.Pool): Promise<BotData> {
  const client = await pool.connect();
  const q = async <T>(sql: string) => (await client.query(sql)).rows as T[];
  try {
    await client.query('begin transaction isolation level repeatable read read only');
    const data: BotData = {
      users: await q(
        `select telegram_id::float8 as "telegramId", first_name as "firstName", username,
           preferred_lang as "preferredLang", language_code as "languageCode", created_at as "createdAt" from users`,
      ),
      webAccounts: await q(
        `select username, role, telegram_id::float8 as "telegramId", password_hash as "passwordHash", created_at as "createdAt" from web_admins`,
      ),
      shops: await q(
        `select id, slug, name, description, name_en as "nameEn", description_en as "descriptionEn", is_visible as "isVisible", vip_only as "vipOnly", closed_at as "closedAt",
                closes_at as "closesAt", vip_club as "vipClub", blacklist, admin_ids as "adminIds", owner_ids as "ownerIds",
                payment_setup as "paymentSetup", currency, disclaimer, disclaimer_version as "disclaimerVersion",
                auto_cancel_hours as "autoCancelHours", shipping_zones as "shippingZones", sort_order as "sortOrder",
                created_at as "createdAt"
           from shops order by sort_order, created_at`,
      ),
      categories: await q(
        `select id, shop_id as "shopId", title, sort_order as "sortOrder" from categories order by sort_order`,
      ),
      products: await q(
        `select id, shop_id as "shopId", category_id as "categoryId", title, description,
                title_en as "titleEn", description_en as "descriptionEn", price, image_url as "imageUrl",
                stock, is_active as "isActive", vip_only as "vipOnly", kind, price_tiers as "priceTiers", created_at as "createdAt"
           from products order by created_at`,
      ),
      variants: await q(
        `select id, product_id as "productId", option_values as "optionValues", price, stock, is_active as "isActive",
                sort_order as "sortOrder"
           from product_variants order by sort_order`,
      ),
      orders: await q(
        `select id, shop_id as "shopId", user_id::float8 as "userId", status::text, total, fee, shipping, testing,
                shipping_zone_name as "shippingZoneName", currency, payment_network as "paymentNetwork",
                payment_tx_hash as "paymentTxHash", payment_method_id as "paymentMethodId",
                amount_submitted as "amountSubmitted", tracking_number as "trackingNumber", carrier,
                amount_paid as "amountPaid", payment_log as "paymentLog", closed_at as "closedAt",
                anonymized_at as "anonymizedAt", created_at as "createdAt", updated_at as "updatedAt"
           from orders order by created_at, id`,
      ),
      orderItems: await q(
        `select order_id as "orderId", product_id as "productId", title, title_en as "titleEn", variant_id as "variantId",
                variant_label as "variantLabel", unit_price as "unitPrice", quantity, subtotal
           from order_items`,
      ),
      testings: await q(
        `select id, shop_id as "shopId", product_id as "productId", lab, contribution, fee_mode as "feeMode", tiers,
                status, draw, report, created_at as "createdAt"
           from testings order by created_at`,
      ),
      testingEntries: await q(
        `select testing_id as "testingId", order_id as "orderId", user_id::float8 as "userId", amount, extra, volunteer,
                created_at as "createdAt"
           from testing_entries order by created_at`,
      ),
      testingReports: await q(
        `select id, testing_id as "testingId", shop_id as "shopId", mime, data, created_at as "createdAt"
           from testing_reports order by created_at`,
      ),
      images: await q(`select id, shop_id as "shopId", mime, data, created_at as "createdAt" from images`),
      acceptances: await q(
        `select shop_id as "shopId", user_id::float8 as "userId", version, accepted_at as "acceptedAt" from disclaimer_acceptances`,
      ),
      platform:
        (
          await q<BotPlatform>(
            `select address_retention_days as "addressRetentionDays", vip_club as "vipClub", blacklist,
                    member_club as "memberClub", supervisor_ids as "supervisorIds", web_banner as "webBanner",
                    private_mode as "privateMode"
               from platform_settings where id = 1`,
          )
        )[0] ?? null,
    };
    await client.query('commit');
    return data;
  } finally {
    client.release();
  }
}
