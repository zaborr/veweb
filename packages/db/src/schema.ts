import { sql } from 'drizzle-orm';
import {
  bigserial,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();

/**
 * A person. Customers, GB admins and superadmins are all accounts; what they
 * may do comes from `isSuperadmin` and from the GBs they administer.
 *
 * Accounts migrated from the bot may have no email yet (`claimable`) and keep
 * their old username to sign in with.
 */
export const accounts = pgTable(
  'accounts',
  {
    id: uuid().primaryKey().defaultRandom(),
    /** Lowercased. Null only for a bot account not claimed yet. */
    email: text(),
    emailVerifiedAt: timestamp({ withTimezone: true }),
    /** Lowercased username from the bot's web accounts. */
    legacyUsername: text(),
    /** Argon2id (or the bot's scrypt, replaced at the next sign-in). */
    passwordHash: text(),
    status: text({ enum: ['active', 'blocked', 'claimable'] })
      .notNull()
      .default('active'),
    isSuperadmin: boolean().notNull().default(false),
    /** May create GBs, and runs (with their team) the ones they create. */
    isOrganizer: boolean().notNull().default(false),
    /** The root administrator of the .env: hidden and untouchable. */
    isRoot: boolean().notNull().default(false),
    /** Authenticator app secret, encrypted with DATA_ENCRYPTION_KEY. */
    totpSecret: text(),
    /** Secret being set up, until the first code from the app confirms it. */
    totpPendingSecret: text(),
    /** Last 30-second step used: a code works only once. */
    totpLastStep: integer().notNull().default(0),
    /** Hashes of the one-time recovery codes. */
    recoveryCodes: jsonb().$type<string[]>().notNull().default([]),
    /** Shown on every page so a fake site cannot copy it. */
    securityPhrase: text(),
    language: text().notNull().default('es'),
    emailNotifications: boolean().notNull().default(true),
    failedSignIns: smallint().notNull().default(0),
    lockedUntil: timestamp({ withTimezone: true }),
    /** Goes up when the password changes: older sessions stop working. */
    sessionVersion: integer().notNull().default(1),
    lastSignInAt: timestamp({ withTimezone: true }),
    /** Last "tasks waiting" email to this admin: at most one a day. */
    lastAdminDigestAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('accounts_email_key').on(t.email),
    uniqueIndex('accounts_legacy_username_key').on(t.legacyUsername),
    // Only one root, ever.
    uniqueIndex('accounts_single_root')
      .on(t.isRoot)
      .where(sql`${t.isRoot}`),
    check('accounts_email_lowercase', sql`${t.email} = lower(${t.email})`),
    check(
      'accounts_identity',
      sql`${t.email} is not null or (${t.status} = 'claimable' and ${t.legacyUsername} is not null)`,
    ),
  ],
);

/** A signed-in browser. The cookie holds a random token; only its hash is here. */
export const sessions = pgTable(
  'sessions',
  {
    tokenHash: text().primaryKey(),
    accountId: uuid()
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    sessionVersion: integer().notNull(),
    /** Admin sessions pass the TOTP step and expire sooner. */
    elevated: boolean().notNull().default(false),
    userAgent: text(),
    createdAt: createdAt(),
    lastSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [index('sessions_account_idx').on(t.accountId), index('sessions_expires_idx').on(t.expiresAt)],
);

/** One-time links sent by email: confirm the address, set a new password. */
export const emailTokens = pgTable(
  'email_tokens',
  {
    id: uuid().primaryKey().defaultRandom(),
    accountId: uuid()
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    purpose: text({ enum: ['verify_email', 'reset_password'] }).notNull(),
    tokenHash: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    usedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('email_tokens_hash_key').on(t.tokenHash),
    index('email_tokens_account_idx').on(t.accountId),
  ],
);

/**
 * Invitations: personal (one email, one use) or for a group (several uses).
 * `claimAccountId` hands over a migrated bot account to whoever accepts it.
 */
export const invitations = pgTable(
  'invitations',
  {
    id: uuid().primaryKey().defaultRandom(),
    codeHash: text().notNull(),
    kind: text({ enum: ['personal', 'group'] }).notNull(),
    /** Personal invitations: the only address that can use it (lowercased). */
    email: text(),
    maxUses: integer().notNull().default(1),
    uses: integer().notNull().default(0),
    expiresAt: timestamp({ withTimezone: true }),
    /** GB the new account gets access to (private GBs); set in phase 3. */
    gbId: uuid(),
    claimAccountId: uuid().references(() => accounts.id, { onDelete: 'cascade' }),
    note: text(),
    createdBy: uuid().references(() => accounts.id, { onDelete: 'set null' }),
    revokedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('invitations_code_key').on(t.codeHash),
    check('invitations_uses', sql`${t.uses} >= 0 and ${t.uses} <= ${t.maxUses}`),
  ],
);

/** Settings of the whole site: a single row with id 1. */
export const platformSettings = pgTable(
  'platform_settings',
  {
    id: smallint().primaryKey().default(1),
    registrationMode: text({ enum: ['open', 'invite'] })
      .notNull()
      .default('invite'),
    /** Days after a GB closes before addresses and phones of its orders are erased. */
    retentionDays: integer().notNull().default(90),
    /** Text of the banner shown on every page; null hides it. */
    banner: text(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('platform_settings_single_row', sql`${t.id} = 1`)],
);

/** Who did what among admins. The root appears as "platform administration". */
export const auditLog = pgTable(
  'audit_log',
  {
    id: bigserial({ mode: 'number' }).primaryKey(),
    actorAccountId: uuid().references(() => accounts.id, { onDelete: 'set null' }),
    actorIsRoot: boolean().notNull().default(false),
    action: text().notNull(),
    gbId: uuid(),
    targetType: text(),
    targetId: text(),
    details: jsonb().$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [
    index('audit_log_gb_idx').on(t.gbId, t.createdAt),
    index('audit_log_actor_idx').on(t.actorAccountId),
  ],
);

/**
 * Emails waiting to be sent by the worker. Emails carry no order data: the
 * template names the kind of news and links to the site.
 */
export const emailOutbox = pgTable(
  'email_outbox',
  {
    id: bigserial({ mode: 'number' }).primaryKey(),
    toEmail: text().notNull(),
    template: text().notNull(),
    /** Only what the template needs, e.g. a one-time link. Never order data. */
    params: jsonb().$type<Record<string, string>>().notNull().default({}),
    /** Lower is sooner: 0 account emails, 1 payment news, 5 bulk messages. */
    priority: smallint().notNull().default(1),
    status: text({ enum: ['pending', 'sent', 'failed'] })
      .notNull()
      .default('pending'),
    attempts: smallint().notNull().default(0),
    lastError: text(),
    sendAfter: timestamp({ withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('email_outbox_pending_idx').on(t.status, t.priority, t.sendAfter)],
);

/**
 * A group buy. Superadmins create it and name its admins; admins run it.
 * `status`: draft (only admins see it) → open (customers buy) → closed (no
 * more orders, payments and shipping go on) → finished.
 */
export const gbs = pgTable(
  'gbs',
  {
    id: uuid().primaryKey().defaultRandom(),
    /** Part of the address: /gb/<slug>. Lowercase letters, digits and dashes. */
    slug: text().notNull(),
    name: text().notNull(),
    description: text().notNull().default(''),
    /** English versions, shown in every language but Spanish (null: the Spanish one). */
    nameEn: text(),
    descriptionEn: text(),
    currency: text().notNull().default('USD'),
    status: text({ enum: ['draft', 'open', 'closed', 'finished'] })
      .notNull()
      .default('draft'),
    /** visible: listed; hidden: only admins; vip: only VIP members. */
    visibility: text({ enum: ['visible', 'hidden', 'vip'] })
      .notNull()
      .default('visible'),
    /** Only accounts on the GB's member list can see it. */
    privateMode: boolean().notNull().default(false),
    /** When it stops taking orders (shown to customers). */
    closesAt: timestamp({ withTimezone: true }),
    /** Units needed for the GB to go ahead; null when there is no minimum. */
    minUnits: integer(),
    /** Conditions customers accept before their first order. */
    terms: text().notNull().default(''),
    termsEn: text(),
    /** Order in the lists, set by dragging (lowest first). */
    position: integer().notNull().default(0),
    /** Goes up when the conditions change: customers accept them again. */
    termsVersion: integer().notNull().default(1),
    /** Unpaid orders are cancelled after this many hours. */
    autoCancelHours: integer().notNull().default(72),
    /** A fixed amount added to every order (handling), 0 for none. */
    orderFeeCents: integer().notNull().default(0),
    /** Extra questions at checkout, set by the organisers. */
    checkoutFields: jsonb().$type<{ label: string; required: boolean }[]>().notNull().default([]),
    createdBy: uuid().references(() => accounts.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('gbs_slug_key').on(t.slug),
    check('gbs_slug_format', sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    check('gbs_min_units', sql`${t.minUnits} is null or ${t.minUnits} > 0`),
  ],
);

/** Who administers each GB. */
export const gbAdmins = pgTable(
  'gb_admins',
  {
    gbId: uuid()
      .notNull()
      .references(() => gbs.id, { onDelete: 'cascade' }),
    accountId: uuid()
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    addedBy: uuid().references(() => accounts.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.gbId, t.accountId] }), index('gb_admins_account_idx').on(t.accountId)],
);

/**
 * VIP, members (private mode) and blocked accounts. `gbId` null means for
 * every GB (only superadmins manage those).
 */
export const accessEntries = pgTable(
  'access_entries',
  {
    id: uuid().primaryKey().defaultRandom(),
    kind: text({ enum: ['vip', 'member', 'blocked'] }).notNull(),
    gbId: uuid().references(() => gbs.id, { onDelete: 'cascade' }),
    accountId: uuid()
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    note: text(),
    addedBy: uuid().references(() => accounts.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    unique('access_entries_key').on(t.kind, t.gbId, t.accountId).nullsNotDistinct(),
    index('access_entries_account_idx').on(t.accountId),
  ],
);

/** Uploaded files (product images; later shipping labels and lab reports), kept on disk. */
export const files = pgTable(
  'files',
  {
    id: uuid().primaryKey().defaultRandom(),
    kind: text({ enum: ['image', 'label', 'report'] }).notNull(),
    /** Path under UPLOADS_DIR. */
    storageKey: text().notNull(),
    mime: text().notNull(),
    size: integer().notNull(),
    sha256: text().notNull(),
    gbId: uuid().references(() => gbs.id, { onDelete: 'set null' }),
    createdBy: uuid().references(() => accounts.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('files_storage_key').on(t.storageKey)],
);

export const categories = pgTable(
  'categories',
  {
    id: uuid().primaryKey().defaultRandom(),
    gbId: uuid()
      .notNull()
      .references(() => gbs.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    nameEn: text(),
    position: integer().notNull().default(0),
  },
  (t) => [index('categories_gb_idx').on(t.gbId, t.position)],
);

export const products = pgTable(
  'products',
  {
    id: uuid().primaryKey().defaultRandom(),
    gbId: uuid()
      .notNull()
      .references(() => gbs.id, { onDelete: 'cascade' }),
    categoryId: uuid().references(() => categories.id, { onDelete: 'set null' }),
    name: text().notNull(),
    description: text().notNull().default(''),
    /** English versions (null: the Spanish one). */
    nameEn: text(),
    descriptionEn: text(),
    imageFileId: uuid().references(() => files.id, { onDelete: 'set null' }),
    /** Hidden products stay for the orders that have them. */
    visible: boolean().notNull().default(true),
    position: integer().notNull().default(0),
    createdAt: createdAt(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('products_gb_idx').on(t.gbId, t.position)],
);

/** What is actually bought: "10 mg · vial", with its price and stock. */
export const productVariants = pgTable(
  'product_variants',
  {
    id: uuid().primaryKey().defaultRandom(),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    /** Whole cents of the GB's currency. */
    priceCents: integer().notNull(),
    /** Units left; null means no limit. */
    stock: integer(),
    position: integer().notNull().default(0),
    /** Removed versions stay (inactive) for the orders that have them. */
    active: boolean().notNull().default(true),
  },
  (t) => [
    index('product_variants_product_idx').on(t.productId),
    check('product_variants_price', sql`${t.priceCents} > 0`),
    check('product_variants_stock', sql`${t.stock} is null or ${t.stock} >= 0`),
  ],
);

/** "From `minQuantity` units, each one costs `unitPriceCents`." */
export const priceTiers = pgTable(
  'price_tiers',
  {
    id: uuid().primaryKey().defaultRandom(),
    variantId: uuid()
      .notNull()
      .references(() => productVariants.id, { onDelete: 'cascade' }),
    minQuantity: integer().notNull(),
    unitPriceCents: integer().notNull(),
  },
  (t) => [
    unique('price_tiers_variant_min').on(t.variantId, t.minQuantity),
    check('price_tiers_values', sql`${t.minQuantity} >= 2 and ${t.unitPriceCents} > 0`),
  ],
);

/** Where a GB ships and what it costs: a flat price per order, optionally free from an amount. */
export const shippingZones = pgTable(
  'shipping_zones',
  {
    id: uuid().primaryKey().defaultRandom(),
    gbId: uuid()
      .notNull()
      .references(() => gbs.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    nameEn: text(),
    priceCents: integer().notNull(),
    /** Free shipping when the products reach this amount; null = never free. */
    freeFromCents: integer(),
    active: boolean().notNull().default(true),
    position: integer().notNull().default(0),
  },
  (t) => [
    index('shipping_zones_gb_idx').on(t.gbId),
    check('shipping_zones_price', sql`${t.priceCents} >= 0`),
  ],
);

/**
 * How a GB is paid: a wallet on a chain (checked on-chain), or a manual
 * method with instructions (checked by an admin).
 */
export const paymentMethods = pgTable(
  'payment_methods',
  {
    id: uuid().primaryKey().defaultRandom(),
    gbId: uuid()
      .notNull()
      .references(() => gbs.id, { onDelete: 'cascade' }),
    kind: text({ enum: ['crypto', 'manual'] }).notNull(),
    chain: text({ enum: ['base', 'ethereum', 'solana'] }),
    token: text({ enum: ['USDC', 'EURC'] }),
    /** Wallet that receives the payments. */
    address: text(),
    /** Manual methods: the name shown ("Transferencia") and how to pay. */
    name: text(),
    instructions: text(),
    /** English versions for a manual method (null: the Spanish one). */
    nameEn: text(),
    instructionsEn: text(),
    active: boolean().notNull().default(true),
    position: integer().notNull().default(0),
  },
  (t) => [
    index('payment_methods_gb_idx').on(t.gbId),
    check(
      'payment_methods_shape',
      sql`(${t.kind} = 'crypto' and ${t.chain} is not null and ${t.token} is not null and ${t.address} is not null) or (${t.kind} = 'manual' and ${t.name} is not null and ${t.instructions} is not null)`,
    ),
  ],
);

/** A customer's saved shipping addresses, encrypted (name, street, phone…). */
export const addresses = pgTable(
  'addresses',
  {
    id: uuid().primaryKey().defaultRandom(),
    accountId: uuid()
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    label: text().notNull().default('Casa'),
    /** JSON of the address, encrypted with DATA_ENCRYPTION_KEY. */
    data: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('addresses_account_idx').on(t.accountId)],
);

/** What a customer is about to order in a GB. */
export const cartItems = pgTable(
  'cart_items',
  {
    accountId: uuid()
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    gbId: uuid()
      .notNull()
      .references(() => gbs.id, { onDelete: 'cascade' }),
    variantId: uuid()
      .notNull()
      .references(() => productVariants.id, { onDelete: 'cascade' }),
    quantity: integer().notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.accountId, t.variantId] }),
    index('cart_items_gb_idx').on(t.accountId, t.gbId),
    check('cart_items_quantity', sql`${t.quantity} > 0 and ${t.quantity} <= 1000`),
  ],
);

/**
 * An order. Totals are frozen when it is placed; the address is a copy
 * (encrypted), so editing a saved address does not change past orders.
 *
 * awaiting_payment → payment_review → paid → shipped, or cancelled.
 */
export const orders = pgTable(
  'orders',
  {
    id: uuid().primaryKey().defaultRandom(),
    /** Short number shown to people: #1042. */
    number: bigserial({ mode: 'number' }).notNull(),
    gbId: uuid()
      .notNull()
      .references(() => gbs.id, { onDelete: 'restrict' }),
    accountId: uuid().references(() => accounts.id, { onDelete: 'set null' }),
    status: text({ enum: ['awaiting_payment', 'payment_review', 'paid', 'shipped', 'cancelled'] })
      .notNull()
      .default('awaiting_payment'),
    currency: text().notNull(),
    itemsCents: integer().notNull(),
    shippingCents: integer().notNull().default(0),
    totalCents: integer().notNull(),
    /** Confirmed so far by admins (partial payments add up). */
    paidCents: integer().notNull().default(0),
    zoneName: text(),
    /** Encrypted copy of the shipping address; erased by the retention clean-up. */
    addressData: text(),
    tracking: text(),
    carrier: text(),
    /** What the customer asked to change the products to; an admin approves or rejects it. */
    /** The organisers asked the customer for their own shipping label, and the file they uploaded. */
    /** Answers to the GB's extra checkout questions. */
    extraFields: jsonb().$type<{ label: string; value: string }[]>(),
    labelRequestedAt: timestamp({ withTimezone: true }),
    labelFileId: uuid(),
    changeRequest: jsonb().$type<{ items: { variantId: string; quantity: number }[]; requestedAt: string }>(),
    /** Money sent back to the customer (paid too much, or cancelled after paying). */
    refundedCents: integer().notNull().default(0),
    refundedAt: timestamp({ withTimezone: true }),
    termsVersion: integer(),
    /** Migrated from the bot. */
    legacy: boolean().notNull().default(false),
    cancelReason: text(),
    createdAt: createdAt(),
    paidAt: timestamp({ withTimezone: true }),
    shippedAt: timestamp({ withTimezone: true }),
    cancelledAt: timestamp({ withTimezone: true }),
    /** When the address was erased (retention). */
    anonymizedAt: timestamp({ withTimezone: true }),
    /** When the customer was reminded to pay (once). */
    reminderSentAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    uniqueIndex('orders_number_key').on(t.number),
    index('orders_gb_status_idx').on(t.gbId, t.status),
    index('orders_account_idx').on(t.accountId, t.createdAt),
    check('orders_amounts', sql`${t.itemsCents} >= 0 and ${t.shippingCents} >= 0 and ${t.paidCents} >= 0`),
  ],
);

/** A line of an order, with the names and price it had when ordered. */
export const orderItems = pgTable(
  'order_items',
  {
    id: uuid().primaryKey().defaultRandom(),
    orderId: uuid()
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    variantId: uuid().references(() => productVariants.id, { onDelete: 'set null' }),
    productName: text().notNull(),
    /** The product's English name when the order was placed. */
    productNameEn: text(),
    variantName: text().notNull(),
    quantity: integer().notNull(),
    unitPriceCents: integer().notNull(),
    lineCents: integer().notNull(),
  },
  (t) => [index('order_items_order_idx').on(t.orderId)],
);

/** Who accepted which version of a GB's conditions. */
export const termsAcceptances = pgTable(
  'terms_acceptances',
  {
    gbId: uuid()
      .notNull()
      .references(() => gbs.id, { onDelete: 'cascade' }),
    accountId: uuid()
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    termsVersion: integer().notNull(),
    acceptedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.gbId, t.accountId, t.termsVersion] })],
);

/**
 * A payment a customer reports for an order. Crypto payments are checked
 * on-chain by the worker (`check`); every payment is accepted or rejected by
 * an admin, who has the last word.
 */
export const payments = pgTable(
  'payments',
  {
    id: uuid().primaryKey().defaultRandom(),
    orderId: uuid()
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    methodId: uuid().references(() => paymentMethods.id, { onDelete: 'set null' }),
    kind: text({ enum: ['crypto', 'manual'] }).notNull(),
    chain: text({ enum: ['base', 'ethereum', 'solana'] }),
    /** Canonical spelling (see normalizeTxHash). Null when the customer could not find it. */
    txHash: text(),
    /** Manual payments: what the customer wrote (reference, sender…). */
    reference: text(),
    /** What the order asked for when the payment was reported. */
    expectedCents: integer().notNull(),
    /**
     * pending: not checked yet; ok: the right amount reached the wallet;
     * short / over: a different amount; failed: no valid transfer to the
     * wallet; used: the hash already paid something else; manual: an admin checks.
     */
    check: text({ enum: ['pending', 'ok', 'short', 'over', 'failed', 'used', 'manual', 'old'] })
      .notNull()
      .default('pending'),
    /** Token units received (6 decimals), as text. */
    receivedUnits: text(),
    checkAttempts: integer().notNull().default(0),
    nextCheckAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    decision: text({ enum: ['accepted', 'rejected'] }),
    /** What the admin counted as paid when accepting. */
    acceptedCents: integer(),
    decidedBy: uuid().references(() => accounts.id, { onDelete: 'set null' }),
    decidedAt: timestamp({ withTimezone: true }),
    note: text(),
    createdAt: createdAt(),
  },
  (t) => [index('payments_order_idx').on(t.orderId), index('payments_check_idx').on(t.check, t.nextCheckAt)],
);

/** Every transaction ever used to pay: one hash pays one order, once. */
export const usedTxHashes = pgTable(
  'used_tx_hashes',
  {
    chain: text().notNull(),
    hash: text().notNull(),
    paymentId: uuid().references(() => payments.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.chain, t.hash] })],
);

/**
 * A lab testing of a product: participants pay a fee (and may give more) into
 * a pot; each tier of tests is done once the pot covers it. Volunteers can
 * donate a unit; the donor is drawn with a Bitcoin block hash anyone can check.
 */
export const testings = pgTable(
  'testings',
  {
    id: uuid().primaryKey().defaultRandom(),
    gbId: uuid()
      .notNull()
      .references(() => gbs.id, { onDelete: 'cascade' }),
    productId: uuid().references(() => products.id, { onDelete: 'set null' }),
    title: text().notNull(),
    titleEn: text(),
    descriptionEn: text(),
    labName: text().notNull(),
    description: text().notNull().default(''),
    /** What each participant pays (cents of the GB's currency). */
    feeCents: integer().notNull(),
    /** mandatory: buying the product adds the fee to the order; optional: whoever wants joins. */
    feeMode: text({ enum: ['mandatory', 'optional'] })
      .notNull()
      .default('optional'),
    /** Tests in order; tier i is covered when the pot reaches the sum of costs up to i. */
    tiers: jsonb().$type<{ name: string; costCents: number }[]>().notNull(),
    status: text({ enum: ['open', 'closed', 'reported', 'cancelled'] })
      .notNull()
      .default('open'),
    /** When the drawn donor's unit was credited back on their order. */
    settledAt: timestamp({ withTimezone: true }),
    /** The donor draw: block hash, ordered candidates and who won. */
    draw: jsonb().$type<{ blockHash: string; candidates: string[]; winner: string; at: string }>(),
    createdAt: createdAt(),
  },
  (t) => [index('testings_gb_idx').on(t.gbId), check('testings_fee', sql`${t.feeCents} >= 0`)],
);

/** Someone's part in a testing, paid through an order. One per account. */
export const testingEntries = pgTable(
  'testing_entries',
  {
    id: uuid().primaryKey().defaultRandom(),
    testingId: uuid()
      .notNull()
      .references(() => testings.id, { onDelete: 'cascade' }),
    accountId: uuid().references(() => accounts.id, { onDelete: 'set null' }),
    orderId: uuid()
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    /** Fee plus what they chose to add. */
    amountCents: integer().notNull(),
    extraCents: integer().notNull().default(0),
    /** Offers to give a unit for the lab. */
    volunteer: boolean().notNull().default(false),
    /** Joining, or adding more later (an extra round). */
    kind: text({ enum: ['join', 'topup'] })
      .notNull()
      .default('join'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('testing_entries_account')
      .on(t.testingId, t.accountId)
      .where(sql`${t.kind} = 'join'`),
    index('testing_entries_order_idx').on(t.orderId),
  ],
);

/** Lab reports (PDF or image) of a testing; the newest is shown first. */
export const testingReports = pgTable(
  'testing_reports',
  {
    id: uuid().primaryKey().defaultRandom(),
    testingId: uuid()
      .notNull()
      .references(() => testings.id, { onDelete: 'cascade' }),
    fileId: uuid()
      .notNull()
      .references(() => files.id, { onDelete: 'cascade' }),
    note: text(),
    createdAt: createdAt(),
  },
  (t) => [index('testing_reports_testing_idx').on(t.testingId)],
);

/**
 * The inbox on the site. Unlike emails, a notification can say what happened
 * ("Tu pago del pedido #1042 está confirmado"): it is read after signing in.
 */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid().primaryKey().defaultRandom(),
    accountId: uuid()
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    title: text().notNull(),
    body: text().notNull().default(''),
    /** Page of the site it is about, e.g. /pedidos/<id>. */
    link: text(),
    readAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('notifications_account_idx').on(t.accountId, t.createdAt)],
);

/** Messages GB admins sent to their buyers. */
export const broadcasts = pgTable('broadcasts', {
  id: uuid().primaryKey().defaultRandom(),
  gbId: uuid()
    .notNull()
    .references(() => gbs.id, { onDelete: 'cascade' }),
  title: text().notNull(),
  body: text().notNull(),
  audience: text({ enum: ['buyers', 'paid'] }).notNull(),
  recipients: integer().notNull(),
  sentBy: uuid().references(() => accounts.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
});

/** Labs kept with their tests and prices, to fill a new testing in one go. Shared by every GB. */
export const labs = pgTable('labs', {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  tests: jsonb().$type<{ name: string; costCents: number }[]>().notNull(),
  createdBy: uuid().references(() => accounts.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
});
