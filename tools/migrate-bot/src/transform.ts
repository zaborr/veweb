import { createHash, randomUUID } from 'node:crypto';
import type {
  accessEntries,
  accounts,
  categories,
  files,
  gbAdmins,
  gbs,
  orderItems,
  orders,
  paymentMethods,
  payments,
  priceTiers,
  productVariants,
  products,
  shippingZones,
  termsAcceptances,
  testingEntries,
  testingReports,
  testings,
  usedTxHashes,
} from '@veweb/db';
import { isLang, langFrom, normalizeTxHash, slugify } from '@veweb/domain';
import type { BotData, BotFile, BotOrder, BotPaymentLogEntry, VipList } from './source';

type Row<T extends { $inferInsert: unknown }> = T['$inferInsert'];
type Chain = 'base' | 'ethereum' | 'solana';

/** A file to write under UPLOADS_DIR, with its row in `files`. */
export interface PlannedFile {
  row: Row<typeof files> & { id: string; storageKey: string };
  bytes: Buffer;
}

/** Everything to insert in veweb, in an order that respects the references. */
export interface Plan {
  accounts: Row<typeof accounts>[];
  gbs: Row<typeof gbs>[];
  gbAdmins: Row<typeof gbAdmins>[];
  accessEntries: Row<typeof accessEntries>[];
  files: PlannedFile[];
  categories: Row<typeof categories>[];
  products: Row<typeof products>[];
  variants: Row<typeof productVariants>[];
  priceTiers: Row<typeof priceTiers>[];
  shippingZones: Row<typeof shippingZones>[];
  paymentMethods: Row<typeof paymentMethods>[];
  orders: Row<typeof orders>[];
  orderItems: Row<typeof orderItems>[];
  payments: Row<typeof payments>[];
  usedTxHashes: Row<typeof usedTxHashes>[];
  testings: Row<typeof testings>[];
  testingEntries: Row<typeof testingEntries>[];
  testingReports: Row<typeof testingReports>[];
  termsAcceptances: Row<typeof termsAcceptances>[];
  settings: { banner: string | null; retentionDays: number } | null;
  /** Things that could not be copied, or were copied differently, for the report. */
  notes: string[];
}

export const SINGLE_VARIANT = 'Única';
/** veweb has no "never": unpaid orders of such GBs are cancelled after a year. */
export const NEVER_CANCEL_HOURS = 24 * 365;

const IMAGE_ID = /images\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

/** The real type of a file, from its first bytes. */
export function fileType(bytes: Buffer): { mime: string; ext: string; image: boolean } | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return { mime: 'image/jpeg', ext: 'jpg', image: true };
  if (bytes.subarray(0, 4).toString('latin1') === '\x89PNG')
    return { mime: 'image/png', ext: 'png', image: true };
  if (
    bytes.subarray(0, 4).toString('latin1') === 'RIFF' &&
    bytes.subarray(8, 12).toString('latin1') === 'WEBP'
  )
    return { mime: 'image/webp', ext: 'webp', image: true };
  if (bytes.subarray(0, 5).toString('latin1') === '%PDF-')
    return { mime: 'application/pdf', ext: 'pdf', image: false };
  return null;
}

/** The chain a payment was made on, from the bot's labels ("USDC · Base", `usdc-base`). */
export function chainOf(...labels: (string | null | undefined)[]): Chain | null {
  for (const label of labels) {
    const text = (label ?? '').toLowerCase();
    if (text.includes('solana')) return 'solana';
    if (text.includes('base')) return 'base';
    if (text.includes('ethereum') || /\beth\b/.test(text)) return 'ethereum';
  }
  return null;
}

/**
 * The (chain, hash) pairs a transaction id must block. Without a known chain,
 * an EVM hash blocks both EVM chains.
 */
export function hashKeys(chain: Chain | null, raw: string): { chain: Chain; hash: string }[] {
  if (chain) {
    const result = normalizeTxHash(chain === 'solana' ? 'solana' : 'evm', raw);
    return result.ok ? [{ chain, hash: result.hash }] : [];
  }
  const evm = normalizeTxHash('evm', raw);
  if (evm.ok) {
    return [
      { chain: 'base', hash: evm.hash },
      { chain: 'ethereum', hash: evm.hash },
    ];
  }
  const solana = normalizeTxHash('solana', raw);
  return solana.ok ? [{ chain: 'solana', hash: solana.hash }] : [];
}

export function orderStatus(
  order: BotOrder,
): 'awaiting_payment' | 'payment_review' | 'paid' | 'shipped' | 'cancelled' {
  switch (order.status) {
    case 'paid':
      return 'paid';
    case 'shipped':
    case 'fulfilled':
      return 'shipped';
    case 'cancelled':
      return 'cancelled';
    default:
      return order.paymentTxHash ? 'payment_review' : 'awaiting_payment';
  }
}

const currencyOf = (token: string) => (token === 'EURC' ? 'EUR' : 'USD');

function lastPaymentAt(log: BotPaymentLogEntry[]): Date | null {
  const at = log.filter((e) => e.type === 'payment').at(-1)?.at;
  return at ? new Date(at) : null;
}

/** Turns the bot's data into veweb rows. Pure: nothing is written here. */
export function planMigration(bot: BotData, now: Date): Plan {
  const plan: Plan = {
    accounts: [],
    gbs: [],
    gbAdmins: [],
    accessEntries: [],
    files: [],
    categories: [],
    products: [],
    variants: [],
    priceTiers: [],
    shippingZones: [],
    paymentMethods: [],
    orders: [],
    orderItems: [],
    payments: [],
    usedTxHashes: [],
    testings: [],
    testingEntries: [],
    testingReports: [],
    termsAcceptances: [],
    settings: null,
    notes: [],
  };
  const note = (text: string) => plan.notes.push(text);
  const count = new Map<string, number>();
  const skip = (reason: string) => count.set(reason, (count.get(reason) ?? 0) + 1);

  // --- Accounts: one per web account and per Telegram user, all to be claimed.
  // Each keeps the bot's language: the one chosen there, else Telegram's.
  const languageOf = new Map(
    bot.users.map((u) => [
      u.telegramId,
      isLang(u.preferredLang) ? u.preferredLang : langFrom(u.languageCode),
    ]),
  );
  const accountOf = new Map<number, string>();
  const usernames = new Set<string>();
  for (const web of bot.webAccounts) {
    const id = randomUUID();
    const username = web.username.toLowerCase();
    usernames.add(username);
    plan.accounts.push({
      id,
      legacyUsername: username,
      passwordHash: web.passwordHash,
      status: 'claimable',
      isSuperadmin: web.role === 'platform' || web.role === 'platform_limited',
      language: (web.telegramId !== null && languageOf.get(web.telegramId)) || 'es',
      createdAt: web.createdAt,
    });
    if (web.telegramId !== null) accountOf.set(web.telegramId, id);
  }
  for (const user of bot.users) {
    if (accountOf.has(user.telegramId)) continue;
    const handle = user.username ? `@${user.username.toLowerCase()}` : null;
    const legacyUsername = handle && !usernames.has(handle) ? handle : `tg:${user.telegramId}`;
    usernames.add(legacyUsername);
    const id = randomUUID();
    plan.accounts.push({
      id,
      legacyUsername,
      status: 'claimable',
      language: languageOf.get(user.telegramId) ?? 'es',
      createdAt: user.createdAt,
    });
    accountOf.set(user.telegramId, id);
  }
  const account = (telegramId: number | null | undefined) =>
    telegramId === null || telegramId === undefined ? null : (accountOf.get(telegramId) ?? null);

  // --- Lists: VIP, members, blocked.
  const accessKeys = new Set<string>();
  const addAccess = (
    kind: 'vip' | 'member' | 'blocked',
    gbId: string | null,
    list: VipList | undefined,
    what: string,
  ) => {
    for (const telegramId of list?.userIds ?? []) {
      const accountId = account(telegramId);
      if (!accountId) {
        skip(`${what}: someone who never opened the bot`);
        continue;
      }
      const key = `${kind}|${gbId}|${accountId}`;
      if (accessKeys.has(key)) continue;
      accessKeys.add(key);
      plan.accessEntries.push({ kind, gbId, accountId, note: 'Copiado del bot' });
    }
    if (list?.usernames?.length) skip(`${what}: @usernames never seen (${list.usernames.join(', ')})`);
    if (list?.groups?.length) skip(`${what}: Telegram groups (no equivalent on the web)`);
  };
  const platform = bot.platform;
  addAccess('vip', null, platform?.vipClub, 'platform VIP list');
  addAccess('blocked', null, platform?.blacklist, 'platform blacklist');
  addAccess('member', null, platform?.memberClub, 'platform member list');

  // --- Files kept in the bot's database.
  const fileOf = new Map<string, string>();
  const addFile = (file: BotFile, gbId: string, kind: 'image' | 'report'): string | null => {
    const known = fileOf.get(file.id);
    if (known) return known;
    if (!file.data) return null;
    const type = fileType(file.data);
    if (!type || (kind === 'image' && !type.image)) return null;
    const id = randomUUID();
    const storageKey = `${kind === 'image' ? 'images' : 'reports'}/${randomUUID()}.${type.ext}`;
    plan.files.push({
      row: {
        id,
        kind,
        storageKey,
        mime: type.mime,
        size: file.data.length,
        sha256: createHash('sha256').update(file.data).digest('hex'),
        gbId,
        createdAt: file.createdAt,
      },
      bytes: file.data,
    });
    fileOf.set(file.id, id);
    return id;
  };
  const images = new Map(bot.images.map((i) => [i.id, i]));

  // --- GBs and everything in them.
  const gbOf = new Map<string, string>();
  const slugs = new Set<string>();
  const productOf = new Map<string, string>();
  const productTitle = new Map<string, string>();
  const variantOf = new Map<string, string>();
  const methodOf = new Map<string, string>();
  for (const shop of bot.shops) {
    const gbId = randomUUID();
    gbOf.set(shop.id, gbId);
    const base = slugify(shop.slug) || slugify(shop.name) || 'gb';
    let slug = base;
    for (let n = 2; slugs.has(slug); n++) slug = `${base}-${n}`;
    slugs.add(slug);
    const closed = shop.closedAt !== null || (shop.closesAt !== null && shop.closesAt <= now);
    plan.gbs.push({
      id: gbId,
      slug,
      name: shop.name,
      description: shop.description,
      nameEn: shop.nameEn || null,
      descriptionEn: shop.descriptionEn || null,
      currency: currencyOf(shop.currency),
      status: closed ? 'closed' : 'open',
      visibility: !shop.isVisible ? 'hidden' : shop.vipOnly ? 'vip' : 'visible',
      privateMode: platform?.privateMode ?? false,
      closesAt: closed ? null : shop.closesAt,
      terms: shop.disclaimer ?? '',
      termsVersion: Math.max(1, shop.disclaimerVersion),
      autoCancelHours: shop.autoCancelHours > 0 ? shop.autoCancelHours : NEVER_CANCEL_HOURS,
      createdAt: shop.createdAt,
    });

    const admins = new Set([...shop.adminIds, ...shop.ownerIds, ...(platform?.supervisorIds ?? [])]);
    for (const telegramId of admins) {
      const accountId = account(telegramId);
      if (accountId) plan.gbAdmins.push({ gbId, accountId });
      else skip('GB team member who never opened the bot');
    }
    addAccess('vip', gbId, shop.vipClub, `VIP list of ${shop.name}`);
    addAccess('blocked', gbId, shop.blacklist, `blacklist of ${shop.name}`);

    shop.shippingZones.forEach((zone, position) => {
      plan.shippingZones.push({
        gbId,
        name: zone.name,
        priceCents: Math.max(0, zone.price),
        freeFromCents: zone.freeFrom,
        active: zone.isActive,
        position,
      });
    });

    const setup = shop.paymentSetup;
    let position = 0;
    for (const pair of setup?.accepted ?? []) {
      const chain = chainOf(pair.chain);
      const address = chain === 'solana' ? setup?.solanaAddress : setup?.evmAddress;
      if (!chain || !address || (pair.token !== 'USDC' && pair.token !== 'EURC')) continue;
      const id = randomUUID();
      plan.paymentMethods.push({
        id,
        gbId,
        kind: 'crypto',
        chain,
        token: pair.token,
        address,
        position: position++,
      });
      methodOf.set(`${shop.id}|${pair.token.toLowerCase()}-${chain}`, id);
    }
    for (const manual of setup?.manual ?? []) {
      const id = randomUUID();
      plan.paymentMethods.push({
        id,
        gbId,
        kind: 'manual',
        name: manual.name,
        instructions: manual.instructions || manual.name,
        active: manual.isActive,
        position: position++,
      });
      methodOf.set(`${shop.id}|${manual.id}`, id);
    }
  }

  const categoryOf = new Map<string, string>();
  for (const cat of bot.categories) {
    const gbId = gbOf.get(cat.shopId);
    if (!gbId) continue;
    const id = randomUUID();
    categoryOf.set(cat.id, id);
    plan.categories.push({ id, gbId, name: cat.title, position: cat.sortOrder });
  }

  const variantsByProduct = new Map<string, BotData['variants']>();
  for (const v of bot.variants) {
    variantsByProduct.set(v.productId, [...(variantsByProduct.get(v.productId) ?? []), v]);
  }
  const positionIn = new Map<string, number>();
  for (const product of bot.products) {
    productTitle.set(product.id, product.title);
    const gbId = gbOf.get(product.shopId);
    if (!gbId) continue;
    if (product.kind !== 'sale') {
      skip('hidden testing products (donations, extra rounds): kept only as order lines');
      continue;
    }
    const id = randomUUID();
    productOf.set(product.id, id);
    const imageId = product.imageUrl?.match(IMAGE_ID)?.[1];
    const image = imageId ? images.get(imageId) : undefined;
    const imageFileId = image ? addFile(image, gbId, 'image') : null;
    if (product.imageUrl && !imageFileId)
      skip('product images not kept in the bot (outside links or unreadable)');
    const position = positionIn.get(gbId) ?? 0;
    positionIn.set(gbId, position + 1);
    if (product.vipOnly) skip('VIP-only products: copied hidden (no such option on the web)');
    plan.products.push({
      id,
      gbId,
      categoryId: product.categoryId ? (categoryOf.get(product.categoryId) ?? null) : null,
      name: product.title,
      description: product.description,
      nameEn: product.titleEn || null,
      descriptionEn: product.descriptionEn || null,
      imageFileId,
      visible: product.isActive && !product.vipOnly,
      position,
      createdAt: product.createdAt,
    });

    const own = variantsByProduct.get(product.id) ?? [];
    const versions =
      own.length > 0
        ? own.map((v) => ({
            botId: v.id as string | null,
            name: v.optionValues.join(' / ') || SINGLE_VARIANT,
            price: v.price ?? product.price,
            ownPrice: v.price !== null,
            stock: v.stock,
            active: v.isActive,
            position: v.sortOrder,
          }))
        : [
            {
              botId: null,
              name: SINGLE_VARIANT,
              price: product.price,
              ownPrice: false,
              stock: product.stock,
              active: true,
              position: 0,
            },
          ];
    for (const version of versions) {
      if (version.price <= 0) {
        skip('versions without a price');
        continue;
      }
      const variantId = randomUUID();
      if (version.botId) variantOf.set(version.botId, variantId);
      else variantOf.set(`product:${product.id}`, variantId);
      plan.variants.push({
        id: variantId,
        productId: id,
        name: version.name.slice(0, 80),
        priceCents: version.price,
        stock: version.stock === null ? null : Math.max(0, version.stock),
        position: version.position,
        active: version.active,
      });
      if (version.ownPrice) continue;
      const seen = new Set<number>();
      for (const tier of product.priceTiers) {
        if (tier.minQty < 2 || tier.price <= 0 || seen.has(tier.minQty)) continue;
        seen.add(tier.minQty);
        plan.priceTiers.push({ variantId, minQuantity: tier.minQty, unitPriceCents: tier.price });
      }
    }
  }

  // --- Orders, with their lines and payments.
  const orderOf = new Map<string, string>();
  const itemsByOrder = new Map<string, BotData['orderItems']>();
  for (const item of bot.orderItems) {
    itemsByOrder.set(item.orderId, [...(itemsByOrder.get(item.orderId) ?? []), item]);
  }
  const usedHashes = new Set<string>();
  const reserve = (chain: Chain | null, raw: string, paymentId: string) => {
    for (const key of hashKeys(chain, raw)) {
      const k = `${key.chain}|${key.hash}`;
      if (usedHashes.has(k)) {
        skip('transaction ids used on more than one order (kept once)');
        continue;
      }
      usedHashes.add(k);
      plan.usedTxHashes.push({ ...key, paymentId });
    }
  };
  for (const order of bot.orders) {
    const gbId = gbOf.get(order.shopId);
    if (!gbId) continue;
    const id = randomUUID();
    orderOf.set(order.id, id);
    const status = orderStatus(order);
    const itemsCents = Math.max(0, order.total - order.shipping);
    const lastPaid = lastPaymentAt(order.paymentLog);
    plan.orders.push({
      id,
      gbId,
      accountId: account(order.userId),
      status,
      currency: currencyOf(order.currency),
      itemsCents,
      shippingCents: order.shipping,
      totalCents: itemsCents + order.shipping,
      paidCents: Math.max(0, order.amountPaid),
      zoneName: order.shippingZoneName,
      tracking: [order.carrier, order.trackingNumber].filter(Boolean).join(' · ') || null,
      legacy: true,
      createdAt: order.createdAt,
      paidAt: status === 'paid' || status === 'shipped' ? (lastPaid ?? order.updatedAt) : null,
      shippedAt: status === 'shipped' ? (order.closedAt ?? order.updatedAt) : null,
      cancelledAt: status === 'cancelled' ? (order.closedAt ?? order.updatedAt) : null,
      cancelReason: status === 'cancelled' ? 'Cancelado en el bot.' : null,
      anonymizedAt: order.anonymizedAt,
      // Customers were already reminded (or not) by the bot: no reminder now.
      reminderSentAt: status === 'awaiting_payment' ? now : null,
    });

    let lines = 0;
    for (const item of itemsByOrder.get(order.id) ?? []) {
      lines += item.subtotal;
      plan.orderItems.push({
        orderId: id,
        variantId: item.variantId
          ? (variantOf.get(item.variantId) ?? null)
          : (variantOf.get(`product:${item.productId}`) ?? null),
        productName: item.title,
        productNameEn: item.titleEn || null,
        variantName: item.variantLabel ?? SINGLE_VARIANT,
        quantity: item.quantity,
        unitPriceCents: item.unitPrice,
        lineCents: item.subtotal,
      });
    }
    if (order.fee > 0) {
      lines += order.fee;
      plan.orderItems.push({
        orderId: id,
        productName: 'Gastos de gestión',
        variantName: SINGLE_VARIANT,
        quantity: 1,
        unitPriceCents: order.fee,
        lineCents: order.fee,
      });
    }
    if (lines < itemsCents) {
      const rest = itemsCents - lines;
      plan.orderItems.push({
        orderId: id,
        productName: order.testing > 0 ? 'Testing de laboratorio' : 'Otros conceptos',
        variantName: SINGLE_VARIANT,
        quantity: 1,
        unitPriceCents: rest,
        lineCents: rest,
      });
    }

    for (const entry of order.paymentLog) {
      if (entry.type !== 'payment') continue;
      const paymentId = randomUUID();
      const chain = chainOf(entry.network);
      const hash = entry.txHash ? hashKeys(chain, entry.txHash)[0] : undefined;
      plan.payments.push({
        id: paymentId,
        orderId: id,
        kind: entry.txHash ? 'crypto' : 'manual',
        chain: hash?.chain ?? chain,
        txHash: hash?.hash ?? entry.txHash,
        expectedCents: entry.amount,
        check: entry.txHash ? 'ok' : 'manual',
        decision: 'accepted',
        acceptedCents: entry.amount,
        decidedAt: new Date(entry.at),
        nextCheckAt: new Date(entry.at),
        note: 'Copiado del bot.',
        createdAt: new Date(entry.at),
      });
      if (entry.txHash) reserve(chain, entry.txHash, paymentId);
    }
    // A transaction still waiting for review: veweb checks it on-chain again.
    if (status === 'payment_review' && order.paymentTxHash) {
      const paymentId = randomUUID();
      const chain = chainOf(order.paymentMethodId, order.paymentNetwork);
      const hash = hashKeys(chain, order.paymentTxHash)[0];
      const methodId = order.paymentMethodId
        ? (methodOf.get(`${order.shopId}|${order.paymentMethodId}`) ?? null)
        : null;
      plan.payments.push({
        id: paymentId,
        orderId: id,
        methodId,
        kind: 'crypto',
        chain: hash?.chain ?? chain,
        txHash: hash?.hash ?? order.paymentTxHash,
        expectedCents:
          order.amountSubmitted > 0 ? order.amountSubmitted : Math.max(0, order.total - order.amountPaid),
        check: hash ? 'pending' : 'failed',
        nextCheckAt: now,
        note: 'Enviado en el bot, pendiente de revisar.',
        createdAt: order.updatedAt,
      });
      reserve(chain, order.paymentTxHash, paymentId);
    }
  }

  // --- Testings.
  const testingOf = new Map<string, string>();
  const hasReport = new Set(bot.testingReports.map((r) => r.testingId));
  for (const testing of bot.testings) {
    const gbId = gbOf.get(testing.shopId);
    if (!gbId) continue;
    const id = randomUUID();
    testingOf.set(testing.id, id);
    const title = productTitle.get(testing.productId);
    const reported = hasReport.has(testing.id) || testing.report !== null;
    plan.testings.push({
      id,
      gbId,
      productId: productOf.get(testing.productId) ?? null,
      title: title ? `${title} · ${testing.lab}` : testing.lab,
      labName: testing.lab,
      description: testing.draw?.hash
        ? `Sorteo del donante hecho en el bot con el bloque ${testing.draw.hash}.`
        : '',
      feeCents: Math.max(0, testing.contribution),
      feeMode: testing.feeMode === 'optional' ? 'optional' : 'mandatory',
      tiers: testing.tiers.filter((t) => t.cost > 0).map((t) => ({ name: t.name, costCents: t.cost })),
      status: reported ? 'reported' : testing.status === 'open' ? 'open' : 'closed',
      createdAt: testing.createdAt,
    });
  }
  const entryKeys = new Set<string>();
  for (const entry of bot.testingEntries) {
    const testingId = testingOf.get(entry.testingId);
    const orderId = orderOf.get(entry.orderId);
    if (!testingId || !orderId) continue;
    const accountId = account(entry.userId);
    if (accountId) {
      const key = `${testingId}|${accountId}`;
      if (entryKeys.has(key)) {
        skip('second testing entries of the same person (kept the first)');
        continue;
      }
      entryKeys.add(key);
    }
    plan.testingEntries.push({
      testingId,
      orderId,
      accountId,
      amountCents: entry.amount,
      extraCents: entry.extra,
      volunteer: entry.volunteer,
      createdAt: entry.createdAt,
    });
  }
  for (const report of bot.testingReports) {
    const testingId = testingOf.get(report.testingId);
    const gbId = gbOf.get(report.shopId);
    if (!testingId || !gbId) continue;
    const fileId = addFile(report, gbId, 'report');
    if (!fileId) {
      skip('lab reports whose file the bot did not keep (only in Telegram)');
      continue;
    }
    plan.testingReports.push({ testingId, fileId, createdAt: report.createdAt });
  }

  // --- Accepted terms.
  const acceptKeys = new Set<string>();
  for (const a of bot.acceptances) {
    const gbId = gbOf.get(a.shopId);
    const accountId = account(a.userId);
    const termsVersion = Math.max(1, a.version);
    const key = `${gbId}|${accountId}|${termsVersion}`;
    if (!gbId || !accountId || acceptKeys.has(key)) continue;
    acceptKeys.add(key);
    plan.termsAcceptances.push({ gbId, accountId, termsVersion, acceptedAt: a.acceptedAt });
  }

  if (platform) {
    plan.settings = { banner: platform.webBanner, retentionDays: Math.max(1, platform.addressRetentionDays) };
  }

  note('Delivery addresses are not copied (they were encrypted on the customers’ devices).');
  note('Security phrases and authenticator secrets are not copied: people set them again.');
  for (const [reason, n] of count) note(`${n} × ${reason}`);
  return plan;
}
