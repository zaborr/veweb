import {
  addresses,
  cartItems,
  gbs,
  orderItems,
  orders,
  priceTiers,
  products,
  productVariants,
  termsAcceptances,
  testingEntries,
} from '@veweb/db';
import { localized, orderTotals, takesOrders, tr, trackingUrl, type Lang } from '@veweb/domain';
import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Account, Deps } from '../context';
import { decryptText, encryptText } from '../lib/crypto';
import { ApiError } from '../lib/errors';
import { changeView } from './changes';
import { settleStatus } from './payments';
import type { Gb } from './gbs';
import { methodsOf, publicMethod, zoneOfGb, zonesOf } from './setup';
import { mandatoryTestingsFor, releaseCancelledEntry } from './testings';

export const addressBody = z.object({
  label: z.string().trim().max(40).default('Casa'),
  name: z.string().trim().min(2, 'Escribe el nombre y los apellidos de quien recibe.').max(100),
  line1: z.string().trim().min(3, 'Escribe la calle y el número.').max(200),
  line2: z.string().trim().max(200).default(''),
  postcode: z.string().trim().min(3, 'Escribe el código postal.').max(20),
  city: z.string().trim().min(2, 'Escribe la ciudad.').max(100),
  region: z.string().trim().max(100).default(''),
  country: z.string().trim().min(2, 'Escribe el país.').max(56),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9 ()-]{6,24}$/, 'Escribe un teléfono, con prefijo si es de fuera.'),
});
export type AddressData = z.infer<typeof addressBody>;

export async function addressesOf(deps: Deps, account: Account) {
  const rows = await deps.db
    .select()
    .from(addresses)
    .where(eq(addresses.accountId, account.id))
    .orderBy(asc(addresses.createdAt));
  return rows.map((r) => ({ id: r.id, ...(JSON.parse(decryptText(deps.dataKey, r.data)) as AddressData) }));
}

export async function saveAddress(deps: Deps, account: Account, data: AddressData, id?: string) {
  const encrypted = encryptText(deps.dataKey, JSON.stringify(data));
  if (id) {
    const [row] = await deps.db
      .update(addresses)
      .set({ label: data.label, data: encrypted })
      .where(and(eq(addresses.id, id), eq(addresses.accountId, account.id)))
      .returning({ id: addresses.id });
    if (!row) throw ApiError.notFound('Esta dirección no existe.');
    return row.id;
  }
  const [row] = await deps.db
    .insert(addresses)
    .values({ accountId: account.id, label: data.label, data: encrypted })
    .returning({ id: addresses.id });
  if (!row) throw new Error('Address not saved');
  return row.id;
}

/** The cart of an account in a GB, priced, with what checkout needs. */
export async function cartOf(deps: Deps, account: Account, gb: Gb) {
  const rows = await deps.db
    .select({ item: cartItems, variant: productVariants, product: products })
    .from(cartItems)
    .innerJoin(productVariants, eq(productVariants.id, cartItems.variantId))
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(and(eq(cartItems.accountId, account.id), eq(cartItems.gbId, gb.id)))
    .orderBy(asc(products.name), asc(productVariants.position));
  const variantIds = rows.map((r) => r.variant.id);
  const tiers =
    variantIds.length === 0
      ? []
      : await deps.db.select().from(priceTiers).where(inArray(priceTiers.variantId, variantIds));
  const usable = rows.filter((r) => r.variant.active && r.product.visible);
  const totals = orderTotals(
    usable.map((r) => ({
      quantity: r.item.quantity,
      basePrice: r.variant.priceCents,
      tiers: tiers
        .filter((t) => t.variantId === r.variant.id)
        .map((t) => ({ minQuantity: t.minQuantity, unitPrice: t.unitPriceCents })),
    })),
    null,
  );
  const [zones, accepted] = await Promise.all([
    zonesOf(deps, gb.id, true),
    deps.db
      .select()
      .from(termsAcceptances)
      .where(
        and(
          eq(termsAcceptances.gbId, gb.id),
          eq(termsAcceptances.accountId, account.id),
          eq(termsAcceptances.termsVersion, gb.termsVersion),
        ),
      ),
  ]);
  const testingFees = await mandatoryTestingsFor(deps, account, gb.id, [
    ...new Set(usable.map((r) => r.product.id)),
  ]);
  return {
    items: usable.map((r, i) => ({
      variantId: r.variant.id,
      productId: r.product.id,
      productName: r.product.name,
      productNameEn: r.product.nameEn,
      variantName: r.variant.name,
      quantity: r.item.quantity,
      unitPriceCents: totals.lines[i]?.unitPrice ?? r.variant.priceCents,
      lineCents: totals.lines[i]?.total ?? 0,
      stock: r.variant.stock,
    })),
    /** Lines whose product was hidden or version removed: they are left out. */
    unavailable: rows.length - usable.length,
    itemsCents: totals.items,
    units: totals.units,
    /** Mandatory lab testings of these products: their fee is added to the order. */
    testingFees: testingFees.map((t) => ({ id: t.id, title: t.title, feeCents: t.feeCents })),
    zones: zones.map((z) => ({
      id: z.id,
      name: z.name,
      nameEn: z.nameEn,
      priceCents: z.priceCents,
      freeFromCents: z.freeFromCents,
    })),
    terms: gb.terms
      ? { text: gb.terms, textEn: gb.termsEn, version: gb.termsVersion, accepted: accepted.length > 0 }
      : null,
    /** Added to every order of the GB. */
    orderFeeCents: gb.orderFeeCents,
    checkoutFields: gb.checkoutFields ?? [],
  };
}

/** The GB's fixed amount per order, as a line of the order. */
export function feeLine(orderId: string, cents: number) {
  return {
    orderId,
    productName: 'Gastos de gestión',
    productNameEn: 'Handling fee',
    variantName: '',
    quantity: 1,
    unitPriceCents: cents,
    lineCents: cents,
  };
}

/** The cart as a customer reads it: organiser texts in their language. */
export function cartFor(cart: Awaited<ReturnType<typeof cartOf>>, lang: Lang) {
  return {
    ...cart,
    items: cart.items.map(({ productNameEn, ...item }) => ({
      ...item,
      productName: localized(lang, item.productName, productNameEn),
    })),
    zones: cart.zones.map(({ nameEn, ...zone }) => ({ ...zone, name: localized(lang, zone.name, nameEn) })),
    terms: cart.terms && {
      text: localized(lang, cart.terms.text, cart.terms.textEn),
      version: cart.terms.version,
      accepted: cart.terms.accepted,
    },
  };
}

/** Sets how many units of a version are in the cart (0 removes it). */
export async function setCartQuantity(
  deps: Deps,
  account: Account,
  gb: Gb,
  variantId: string,
  quantity: number,
) {
  if (!takesOrders(gb.status, gb.closesAt, deps.now()))
    throw ApiError.conflict('gb_closed', 'Este GB no acepta pedidos ahora.');
  const [row] = await deps.db
    .select({ variant: productVariants, product: products })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(and(eq(productVariants.id, variantId), eq(products.gbId, gb.id)));
  if (!row || !row.variant.active || !row.product.visible)
    throw ApiError.notFound('Este producto ya no está.');
  if (quantity === 0) {
    await deps.db
      .delete(cartItems)
      .where(and(eq(cartItems.accountId, account.id), eq(cartItems.variantId, variantId)));
    return;
  }
  if (row.variant.stock !== null && quantity > row.variant.stock) {
    throw ApiError.conflict(
      'out_of_stock',
      row.variant.stock === 0 ? 'Este producto está agotado.' : 'Solo quedan {stock} unidades de {name}.',
      { stock: row.variant.stock, name: row.product.name },
    );
  }
  await deps.db
    .insert(cartItems)
    .values({ accountId: account.id, gbId: gb.id, variantId, quantity, updatedAt: deps.now() })
    .onConflictDoUpdate({
      target: [cartItems.accountId, cartItems.variantId],
      set: { quantity, updatedAt: deps.now() },
    });
}

export interface CheckoutInput {
  zoneId?: string | null | undefined;
  addressId?: string | null | undefined;
  acceptTerms?: boolean | undefined;
  /** Answers to the GB's extra questions, in their order. */
  extra?: string[] | undefined;
}

/** The answers to a GB's extra checkout questions, checked. */
function extraAnswers(gb: Gb, extra: string[] | undefined) {
  const fields = gb.checkoutFields ?? [];
  const answers = fields.map((f, i) => ({ label: f.label, value: (extra?.[i] ?? '').trim().slice(0, 500) }));
  const missing = fields.findIndex((f, i) => f.required && !answers[i]!.value);
  if (missing >= 0) {
    throw new ApiError(400, 'extra_required', 'Rellena «{label}».', undefined, {
      label: fields[missing]!.label,
    });
  }
  return answers.length > 0 ? answers : null;
}

/**
 * Turns the cart into an order: checks the GB takes orders, the email is
 * confirmed, the conditions accepted, stock left (taken inside the same
 * transaction), prices with discounts and shipping; copies the address.
 */
export async function placeOrder(deps: Deps, account: Account, gb: Gb, input: CheckoutInput) {
  if (!account.emailVerifiedAt) {
    throw ApiError.forbidden(
      'verify_email',
      'Confirma tu correo antes de hacer un pedido. Mira el enlace que te enviamos.',
    );
  }
  if (!takesOrders(gb.status, gb.closesAt, deps.now()))
    throw ApiError.conflict('gb_closed', 'Este GB no acepta pedidos ahora.');

  const cart = await cartOf(deps, account, gb);
  if (cart.items.length === 0) throw ApiError.badRequest('empty_cart', 'Tu carrito está vacío.');
  if (cart.terms && !cart.terms.accepted && !input.acceptTerms) {
    throw ApiError.badRequest('accept_terms', 'Lee y acepta las condiciones del GB para seguir.', {
      acceptTerms: 'Marca la casilla para aceptar las condiciones.',
    });
  }

  let zone: Awaited<ReturnType<typeof zoneOfGb>> | null = null;
  let addressData: string | null = null;
  if (cart.zones.length > 0) {
    if (!input.zoneId) {
      throw ApiError.badRequest('zone_required', 'Elige a qué zona te lo enviamos.', {
        zoneId: 'Elige una zona.',
      });
    }
    zone = await zoneOfGb(deps, gb.id, input.zoneId);
    if (!zone.active)
      throw ApiError.badRequest('zone_required', 'Esa zona ya no está disponible. Elige otra.');
    if (!input.addressId) {
      throw ApiError.badRequest('address_required', 'Elige la dirección de envío.', {
        addressId: 'Elige una dirección.',
      });
    }
    const [address] = await deps.db
      .select()
      .from(addresses)
      .where(and(eq(addresses.id, input.addressId), eq(addresses.accountId, account.id)));
    if (!address) throw ApiError.badRequest('address_required', 'Esa dirección no existe. Elige otra.');
    // Re-encrypted on its own: the order keeps the address as it is today.
    addressData = encryptText(deps.dataKey, decryptText(deps.dataKey, address.data));
  }

  const shipping =
    zone && !(zone.freeFromCents !== null && cart.itemsCents >= zone.freeFromCents) ? zone.priceCents : 0;
  const extraFields = extraAnswers(gb, input.extra);
  const fees = cart.testingFees.reduce((sum, t) => sum + t.feeCents, 0) + gb.orderFeeCents;

  return deps.db.transaction(async (tx) => {
    // The cart is emptied first: a second click (or a second tab) finds it
    // empty and makes no second order.
    const emptied = await tx
      .delete(cartItems)
      .where(and(eq(cartItems.accountId, account.id), eq(cartItems.gbId, gb.id)))
      .returning({ variantId: cartItems.variantId, quantity: cartItems.quantity });
    const unchanged = cart.items.every((item) =>
      emptied.some((e) => e.variantId === item.variantId && e.quantity === item.quantity),
    );
    if (!unchanged) {
      throw ApiError.conflict(
        'cart_changed',
        'Tu carrito acaba de cambiar o el pedido ya está hecho. Revísalo.',
      );
    }
    for (const item of cart.items) {
      const taken = await tx
        .update(productVariants)
        .set({ stock: sql`${productVariants.stock} - ${item.quantity}` })
        .where(
          and(
            eq(productVariants.id, item.variantId),
            or(isNull(productVariants.stock), sql`${productVariants.stock} >= ${item.quantity}`),
          ),
        )
        .returning({ id: productVariants.id });
      if (taken.length === 0) {
        throw ApiError.conflict(
          'out_of_stock',
          'No quedan suficientes unidades de {product} ({variant}). Cambia la cantidad en tu carrito.',
          { product: item.productName, variant: item.variantName },
        );
      }
    }
    if (cart.terms && !cart.terms.accepted) {
      await tx
        .insert(termsAcceptances)
        .values({ gbId: gb.id, accountId: account.id, termsVersion: gb.termsVersion })
        .onConflictDoNothing();
    }
    const [order] = await tx
      .insert(orders)
      .values({
        gbId: gb.id,
        accountId: account.id,
        currency: gb.currency,
        itemsCents: cart.itemsCents + fees,
        shippingCents: shipping,
        totalCents: cart.itemsCents + fees + shipping,
        zoneName: zone?.name ?? null,
        addressData,
        extraFields,
        termsVersion: cart.terms ? gb.termsVersion : null,
        createdAt: deps.now(),
      })
      .returning();
    if (!order) throw new Error('Order not created');
    await tx.insert(orderItems).values(
      cart.items.map((i) => ({
        orderId: order.id,
        variantId: i.variantId,
        productName: i.productName,
        productNameEn: i.productNameEn,
        variantName: i.variantName,
        quantity: i.quantity,
        unitPriceCents: i.unitPriceCents,
        lineCents: i.lineCents,
      })),
    );
    if (gb.orderFeeCents > 0) await tx.insert(orderItems).values(feeLine(order.id, gb.orderFeeCents));
    for (const t of cart.testingFees) {
      await releaseCancelledEntry(tx, t.id, account.id);
      await tx.insert(orderItems).values({
        orderId: order.id,
        productName: 'Testing de laboratorio',
        productNameEn: 'Lab testing',
        variantName: t.title,
        quantity: 1,
        unitPriceCents: t.feeCents,
        lineCents: t.feeCents,
      });
      await tx
        .insert(testingEntries)
        .values({ testingId: t.id, accountId: account.id, orderId: order.id, amountCents: t.feeCents })
        .onConflictDoNothing();
    }
    return order;
  });
}

type OrderRow = typeof orders.$inferSelect;

/** Everything about one order, for its customer or its GB's admins. */
export async function orderView(deps: Deps, order: OrderRow, withPaymentMethods: boolean, lang: Lang = 'es') {
  const items = await deps.db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
  const methods = withPaymentMethods
    ? (await methodsOf(deps, order.gbId, true)).map((m) => publicMethod(m, lang))
    : [];
  const [gb] = await deps.db.select().from(gbs).where(eq(gbs.id, order.gbId));
  return {
    id: order.id,
    number: order.number,
    gbId: order.gbId,
    gbSlug: gb?.slug ?? null,
    /** The customer may ask to change its products: not shipped, and the GB still takes orders. */
    changeable:
      ['awaiting_payment', 'payment_review', 'paid'].includes(order.status) &&
      Boolean(gb && takesOrders(gb.status, gb.closesAt, deps.now())),
    change: await changeView(deps, order, lang),
    status: order.status,
    currency: order.currency,
    itemsCents: order.itemsCents,
    shippingCents: order.shippingCents,
    totalCents: order.totalCents,
    paidCents: order.paidCents,
    refundedCents: order.refundedCents,
    /** It ships and nobody gave the address yet (an order made by the organisers). */
    needsAddress:
      Boolean(order.zoneName) &&
      !order.addressData &&
      order.status !== 'shipped' &&
      order.status !== 'cancelled',
    zoneName: order.zoneName,
    address: order.addressData
      ? (JSON.parse(decryptText(deps.dataKey, order.addressData)) as AddressData)
      : null,
    extraFields: order.extraFields ?? [],
    labelRequested: order.labelRequestedAt !== null,
    hasLabel: order.labelFileId !== null,
    tracking: order.tracking,
    carrier: order.carrier,
    trackingUrl: trackingUrl(order.carrier, order.tracking),
    // Reasons written by the system are translated; an organiser's stays as written.
    cancelReason: order.cancelReason === null ? null : tr(lang, order.cancelReason),
    createdAt: order.createdAt,
    paidAt: order.paidAt,
    shippedAt: order.shippedAt,
    items: items.map((i) => ({
      variantId: i.variantId,
      productName: localized(lang, i.productName, i.productNameEn),
      variantName: i.variantName,
      quantity: i.quantity,
      unitPriceCents: i.unitPriceCents,
      lineCents: i.lineCents,
    })),
    paymentMethods: methods,
  };
}

export async function ordersOf(deps: Deps, account: Account) {
  return deps.db
    .select()
    .from(orders)
    .where(eq(orders.accountId, account.id))
    .orderBy(desc(orders.createdAt));
}

export async function ownOrder(deps: Deps, account: Account, id: string): Promise<OrderRow> {
  const [order] = await deps.db
    .select()
    .from(orders)
    .where(and(eq(orders.id, id), eq(orders.accountId, account.id)));
  if (!order) throw ApiError.notFound('Este pedido no existe.');
  return order;
}

/** Cancels an unpaid order and puts its units back in stock. */
export async function cancelOrder(deps: Deps, order: OrderRow, reason: string) {
  if (order.status !== 'awaiting_payment') {
    throw ApiError.conflict(
      'cannot_cancel',
      'Este pedido ya no se puede cancelar desde aquí. Escribe al organizador.',
    );
  }
  await deps.db.transaction(async (tx) => {
    const [cancelled] = await tx
      .update(orders)
      .set({ status: 'cancelled', cancelledAt: deps.now(), cancelReason: reason })
      .where(and(eq(orders.id, order.id), eq(orders.status, 'awaiting_payment')))
      .returning({ id: orders.id });
    if (!cancelled) throw ApiError.conflict('cannot_cancel', 'Este pedido ya no se puede cancelar.');
    const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, order.id));
    for (const item of items) {
      if (!item.variantId) continue;
      await tx
        .update(productVariants)
        .set({ stock: sql`${productVariants.stock} + ${item.quantity}` })
        .where(and(eq(productVariants.id, item.variantId), sql`${productVariants.stock} is not null`));
    }
  });
}

export interface ManualOrderInput {
  email: string;
  items: { variantId: string; quantity: number }[];
  zoneId?: string | null | undefined;
}

/**
 * An order the organisers make for someone (agreed by other means): priced
 * like any other, stock taken, waiting for payment. The customer is told and
 * pays it as usual; if it ships, they add the address on the order.
 */
export async function createOrderFor(deps: Deps, gb: Gb, account: Account, input: ManualOrderInput) {
  if (input.items.length === 0) throw ApiError.badRequest('empty_order', 'Añade al menos un producto.');
  const ids = [...new Set(input.items.map((i) => i.variantId))];
  if (ids.length !== input.items.length) {
    throw ApiError.badRequest('duplicate_variant', 'Cada versión solo puede ir una vez; suma las unidades.');
  }
  const rows = await deps.db
    .select({ variant: productVariants, product: products })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(and(inArray(productVariants.id, ids), eq(products.gbId, gb.id), eq(productVariants.active, true)));
  if (rows.length !== ids.length) throw ApiError.badRequest('bad_variant', 'Algún producto ya no está.');
  const tiers = await deps.db.select().from(priceTiers).where(inArray(priceTiers.variantId, ids));
  const lines = input.items.map((item) => {
    const row = rows.find((r) => r.variant.id === item.variantId)!;
    return { ...row, quantity: item.quantity };
  });
  const totals = orderTotals(
    lines.map((l) => ({
      quantity: l.quantity,
      basePrice: l.variant.priceCents,
      tiers: tiers
        .filter((t) => t.variantId === l.variant.id)
        .map((t) => ({ minQuantity: t.minQuantity, unitPrice: t.unitPriceCents })),
    })),
    null,
  );
  const zone = input.zoneId ? await zoneOfGb(deps, gb.id, input.zoneId) : null;
  const shipping =
    zone && !(zone.freeFromCents !== null && totals.items >= zone.freeFromCents) ? zone.priceCents : 0;

  return deps.db.transaction(async (tx) => {
    for (const l of lines) {
      const taken = await tx
        .update(productVariants)
        .set({ stock: sql`${productVariants.stock} - ${l.quantity}` })
        .where(
          and(
            eq(productVariants.id, l.variant.id),
            or(isNull(productVariants.stock), sql`${productVariants.stock} >= ${l.quantity}`),
          ),
        )
        .returning({ id: productVariants.id });
      if (taken.length === 0) {
        throw ApiError.conflict('out_of_stock', 'Solo quedan {stock} unidades de {name}.', {
          stock: l.variant.stock ?? 0,
          name: `${l.product.name} (${l.variant.name})`,
        });
      }
    }
    const [order] = await tx
      .insert(orders)
      .values({
        gbId: gb.id,
        accountId: account.id,
        currency: gb.currency,
        itemsCents: totals.items + gb.orderFeeCents,
        shippingCents: shipping,
        totalCents: totals.items + gb.orderFeeCents + shipping,
        zoneName: zone?.name ?? null,
        createdAt: deps.now(),
      })
      .returning();
    if (!order) throw new Error('Order not created');
    await tx.insert(orderItems).values(
      lines.map((l, i) => ({
        orderId: order.id,
        variantId: l.variant.id,
        productName: l.product.name,
        productNameEn: l.product.nameEn,
        variantName: l.variant.name,
        quantity: l.quantity,
        unitPriceCents: totals.lines[i]?.unitPrice ?? l.variant.priceCents,
        lineCents: totals.lines[i]?.total ?? 0,
      })),
    );
    if (gb.orderFeeCents > 0) await tx.insert(orderItems).values(feeLine(order.id, gb.orderFeeCents));
    return order;
  });
}

/**
 * The customer gives the address of an order that ships and has none (one
 * the organisers made for them), while it has not been sent.
 */
export async function setOrderAddress(deps: Deps, account: Account, order: OrderRow, addressId: string) {
  if (!order.zoneName || order.addressData || order.status === 'shipped' || order.status === 'cancelled') {
    throw ApiError.conflict('address_set', 'Este pedido no necesita dirección.');
  }
  const [address] = await deps.db
    .select()
    .from(addresses)
    .where(and(eq(addresses.id, addressId), eq(addresses.accountId, account.id)));
  if (!address) throw ApiError.badRequest('address_required', 'Esa dirección no existe. Elige otra.');
  const data = encryptText(deps.dataKey, decryptText(deps.dataKey, address.data));
  await deps.db
    .update(orders)
    .set({ addressData: data })
    .where(and(eq(orders.id, order.id), isNull(orders.addressData)));
}

/**
 * Removes an order for good: only a cancelled one with no money left in it
 * (nothing paid, or all returned). Its payments go with it; the hashes stay
 * used.
 */
export async function deleteOrder(deps: Deps, gb: Gb, orderId: string) {
  const [order] = await deps.db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.gbId, gb.id)));
  if (!order) throw ApiError.notFound('Este pedido no existe.');
  if (order.status !== 'cancelled' || order.paidCents > order.refundedCents) {
    throw ApiError.conflict(
      'not_deletable',
      'Solo se borran pedidos cancelados sin dinero pendiente de devolver.',
    );
  }
  await deps.db.delete(orders).where(eq(orders.id, order.id));
  return order;
}

/**
 * Money given back inside an order (a donated unit, a cancelled testing):
 * a negative line, a lower total, and the status from what is paid; what
 * was paid beyond the new total shows under «Por devolver».
 */
export async function creditOrder(
  tx: Parameters<Parameters<Deps['db']['transaction']>[0]>[0],
  order: OrderRow,
  line: { name: string; nameEn: string; detail: string; cents: number },
  now: Date,
) {
  const cents = Math.min(line.cents, order.itemsCents);
  if (cents <= 0) return order;
  await tx.insert(orderItems).values({
    orderId: order.id,
    productName: line.name,
    productNameEn: line.nameEn,
    variantName: line.detail,
    quantity: 1,
    unitPriceCents: -cents,
    lineCents: -cents,
  });
  const [updated] = await tx
    .update(orders)
    .set({ itemsCents: order.itemsCents - cents, totalCents: order.totalCents - cents })
    .where(eq(orders.id, order.id))
    .returning();
  return order.status === 'shipped' || order.status === 'cancelled'
    ? updated!
    : settleStatus(tx, updated!, now);
}
