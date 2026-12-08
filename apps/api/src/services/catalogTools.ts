import {
  accessEntries,
  categories,
  gbAdmins,
  gbs,
  paymentMethods,
  priceTiers,
  products,
  productVariants,
  shippingZones,
} from '@veweb/db';
import { formatCents, parseCents } from '@veweb/domain';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Account, Deps } from '../context';
import { buildCsv } from '../lib/export/xlsx';
import { ApiError } from '../lib/errors';
import { firstPosition, freeSlug, type Gb } from './gbs';

type Db = Pick<Deps['db'], 'select' | 'insert' | 'update'>;

/** The columns of the catalogue CSV, in Spanish whatever the language: the same file goes back in. */
export const CSV_COLUMNS = [
  'categoria',
  'producto',
  'producto_en',
  'descripcion',
  'descripcion_en',
  'version',
  'precio',
  'stock',
  'visible',
  'descuentos',
] as const;

const money = (cents: number) => formatCents(cents).replace(/\./g, '');

/** The whole catalogue, one row per version. Discounts read «5:10,15 | 10:8,75» (from 5 units, 10,15 each). */
export async function catalogCsv(deps: Deps, gb: Gb): Promise<Buffer> {
  const cats = await deps.db.select().from(categories).where(eq(categories.gbId, gb.id));
  const prods = await deps.db
    .select()
    .from(products)
    .where(eq(products.gbId, gb.id))
    .orderBy(asc(products.position), asc(products.name));
  const ids = prods.map((p) => p.id);
  const variants =
    ids.length === 0
      ? []
      : await deps.db
          .select()
          .from(productVariants)
          .where(and(inArray(productVariants.productId, ids), eq(productVariants.active, true)))
          .orderBy(asc(productVariants.position));
  const vids = variants.map((v) => v.id);
  const tiers =
    vids.length === 0
      ? []
      : await deps.db
          .select()
          .from(priceTiers)
          .where(inArray(priceTiers.variantId, vids))
          .orderBy(asc(priceTiers.minQuantity));
  const rows: string[][] = [[...CSV_COLUMNS]];
  for (const p of prods) {
    for (const v of variants.filter((x) => x.productId === p.id)) {
      rows.push([
        cats.find((c) => c.id === p.categoryId)?.name ?? '',
        p.name,
        p.nameEn ?? '',
        p.description,
        p.descriptionEn ?? '',
        v.name,
        money(v.priceCents),
        v.stock === null ? '' : String(v.stock),
        p.visible ? 'sí' : 'no',
        tiers
          .filter((t) => t.variantId === v.id)
          .map((t) => `${t.minQuantity}:${money(t.unitPriceCents)}`)
          .join(' | '),
      ]);
    }
  }
  // In CSV a cell starting with = + - @ would run as a formula: those become plain text.
  return buildCsv(rows.map((r) => r.map((cell) => (/^[=+\-@]/.test(cell) ? `'${cell}` : cell))));
}

/** Splits CSV text (comma or semicolon, as Excel saves it in Spain) into rows of cells. */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? '';
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i]!;
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

interface ParsedProduct {
  category: string;
  name: string;
  nameEn: string | null;
  description: string;
  descriptionEn: string | null;
  visible: boolean;
  variants: {
    name: string;
    priceCents: number;
    stock: number | null;
    tiers: { minQuantity: number; unitPriceCents: number }[];
  }[];
}

export interface ImportReport {
  products: number;
  variants: number;
  newCategories: string[];
  /** Products already in the GB with that name: left as they are. */
  skipped: string[];
  errors: { line: number; message: string }[];
}

function readRows(rows: string[][]) {
  const errors: ImportReport['errors'] = [];
  const header = (rows[0] ?? []).map((h) => h.trim().toLowerCase().replace(/^'/, ''));
  const col = (name: (typeof CSV_COLUMNS)[number]) => header.indexOf(name);
  if (col('producto') < 0 || col('precio') < 0) {
    return { list: [], errors: [{ line: 1, message: 'Faltan las columnas «producto» y «precio».' }] };
  }
  const byName = new Map<string, ParsedProduct>();
  rows.slice(1).forEach((r, index) => {
    const line = index + 2;
    const get = (name: (typeof CSV_COLUMNS)[number]) => {
      const i = col(name);
      return i < 0 ? '' : (r[i] ?? '').trim().replace(/^'(?=[=+\-@])/, '');
    };
    const name = get('producto');
    if (!name) return void errors.push({ line, message: 'Falta el nombre del producto.' });
    const price = parseCents(get('precio'));
    if (price === null || price <= 0) return void errors.push({ line, message: 'El precio no es válido.' });
    const stockText = get('stock');
    const stock = stockText === '' ? null : Number(stockText);
    if (stock !== null && (!Number.isInteger(stock) || stock < 0)) {
      return void errors.push({ line, message: 'El stock no es válido.' });
    }
    const tiers: ParsedProduct['variants'][number]['tiers'] = [];
    for (const part of get('descuentos')
      .split('|')
      .map((x) => x.trim())
      .filter(Boolean)) {
      const [min, each] = part.split(':');
      const minQuantity = Number(min?.trim());
      const unitPriceCents = parseCents(each ?? '');
      if (
        !Number.isInteger(minQuantity) ||
        minQuantity < 2 ||
        unitPriceCents === null ||
        unitPriceCents <= 0
      ) {
        return void errors.push({
          line,
          message: 'Los descuentos no son válidos: escribe «5:10,15 | 10:8,75».',
        });
      }
      tiers.push({ minQuantity, unitPriceCents });
    }
    const product = byName.get(name.toLowerCase()) ?? {
      category: get('categoria'),
      name,
      nameEn: get('producto_en') || null,
      description: get('descripcion'),
      descriptionEn: get('descripcion_en') || null,
      visible: !/^(no|false|0)$/i.test(get('visible')),
      variants: [],
    };
    product.variants.push({ name: get('version') || 'Única', priceCents: price, stock, tiers });
    byName.set(name.toLowerCase(), product);
  });
  return { list: [...byName.values()], errors };
}

/**
 * Adds the products of a CSV to a GB (the file the export gives, or one
 * written by hand). Products already there by name are left alone. With
 * `write` false it only says what it would do.
 */
export async function importCatalog(deps: Deps, gb: Gb, text: string, write: boolean): Promise<ImportReport> {
  const { list, errors } = readRows(parseCsv(text));
  const existing = await deps.db
    .select({ name: products.name })
    .from(products)
    .where(eq(products.gbId, gb.id));
  const taken = new Set(existing.map((p) => p.name.toLowerCase()));
  const fresh = list.filter((p) => !taken.has(p.name.toLowerCase()));
  const cats = await deps.db.select().from(categories).where(eq(categories.gbId, gb.id));
  const newCategories = [
    ...new Set(
      fresh
        .map((p) => p.category)
        .filter((c) => c && !cats.some((x) => x.name.toLowerCase() === c.toLowerCase())),
    ),
  ];
  const report: ImportReport = {
    products: fresh.length,
    variants: fresh.reduce((n, p) => n + p.variants.length, 0),
    newCategories,
    skipped: list.filter((p) => taken.has(p.name.toLowerCase())).map((p) => p.name),
    errors,
  };
  if (!write) return report;
  if (errors.length > 0)
    throw ApiError.badRequest('bad_csv', 'Corrige los errores del archivo antes de importarlo.');
  await deps.db.transaction(async (tx) => {
    const categoryIds = await ensureCategories(
      tx,
      gb.id,
      fresh.map((p) => ({ name: p.category, nameEn: null })),
    );
    let position = await nextProductPosition(tx, gb.id);
    for (const p of fresh) {
      const [row] = await tx
        .insert(products)
        .values({
          gbId: gb.id,
          categoryId: p.category ? (categoryIds.get(p.category.toLowerCase()) ?? null) : null,
          name: p.name,
          nameEn: p.nameEn,
          description: p.description,
          descriptionEn: p.descriptionEn,
          visible: p.visible,
          position: position++,
        })
        .returning();
      for (const [i, v] of p.variants.entries()) {
        const [variant] = await tx
          .insert(productVariants)
          .values({ productId: row!.id, name: v.name, priceCents: v.priceCents, stock: v.stock, position: i })
          .returning();
        if (v.tiers.length > 0) {
          await tx.insert(priceTiers).values(v.tiers.map((t) => ({ ...t, variantId: variant!.id })));
        }
      }
    }
  });
  return report;
}

async function nextProductPosition(db: Db, gbId: string): Promise<number> {
  const [row] = await db
    .select({ max: sql<number | null>`max(${products.position})` })
    .from(products)
    .where(eq(products.gbId, gbId));
  return row?.max === null || row?.max === undefined ? 0 : Number(row.max) + 1;
}

/** The ids of categories by lower-case name, creating the missing ones. */
async function ensureCategories(db: Db, gbId: string, wanted: { name: string; nameEn: string | null }[]) {
  const existing = await db.select().from(categories).where(eq(categories.gbId, gbId));
  const ids = new Map(existing.map((c) => [c.name.toLowerCase(), c.id]));
  let position = existing.length;
  for (const c of wanted) {
    if (!c.name || ids.has(c.name.toLowerCase())) continue;
    const [row] = await db
      .insert(categories)
      .values({ gbId, name: c.name, nameEn: c.nameEn, position: position++ })
      .returning();
    ids.set(c.name.toLowerCase(), row!.id);
  }
  return ids;
}

/**
 * Copies products (all, or the ones named) from one GB to another, with their
 * versions, discounts, photo and category (matched or created by name).
 * Stock is not copied: it belongs to the other GB.
 */
export async function copyProducts(db: Db, fromGbId: string, toGbId: string, productIds?: string[]) {
  const source = await db
    .select()
    .from(products)
    .where(
      productIds
        ? and(eq(products.gbId, fromGbId), inArray(products.id, productIds))
        : eq(products.gbId, fromGbId),
    )
    .orderBy(asc(products.position), asc(products.name));
  if (source.length === 0) return 0;
  const cats = await db.select().from(categories).where(eq(categories.gbId, fromGbId));
  const used = cats.filter((c) => source.some((p) => p.categoryId === c.id));
  const categoryIds = await ensureCategories(
    db,
    toGbId,
    used.map((c) => ({ name: c.name, nameEn: c.nameEn })),
  );
  const variants = await db
    .select()
    .from(productVariants)
    .where(
      inArray(
        productVariants.productId,
        source.map((p) => p.id),
      ),
    )
    .orderBy(asc(productVariants.position));
  const tiers =
    variants.length === 0
      ? []
      : await db
          .select()
          .from(priceTiers)
          .where(
            inArray(
              priceTiers.variantId,
              variants.map((v) => v.id),
            ),
          );
  let position = await nextProductPosition(db, toGbId);
  for (const p of source) {
    const category = cats.find((c) => c.id === p.categoryId);
    const [row] = await db
      .insert(products)
      .values({
        gbId: toGbId,
        categoryId: category ? (categoryIds.get(category.name.toLowerCase()) ?? null) : null,
        name: p.name,
        nameEn: p.nameEn,
        description: p.description,
        descriptionEn: p.descriptionEn,
        imageFileId: p.imageFileId,
        visible: p.visible,
        position: position++,
      })
      .returning();
    for (const v of variants.filter((x) => x.productId === p.id)) {
      const [variant] = await db
        .insert(productVariants)
        .values({
          productId: row!.id,
          name: v.name,
          priceCents: v.priceCents,
          position: v.position,
          active: v.active,
        })
        .returning();
      const own = tiers.filter((t) => t.variantId === v.id);
      if (own.length > 0) {
        await db
          .insert(priceTiers)
          .values(
            own.map((t) => ({
              variantId: variant!.id,
              minQuantity: t.minQuantity,
              unitPriceCents: t.unitPriceCents,
            })),
          );
      }
    }
  }
  return source.length;
}

/**
 * A new GB like this one, as a draft: its settings, terms, shipping zones,
 * payment methods, catalogue, team and access lists. Orders, carts and
 * testings stay with the original.
 */
export async function duplicateGb(deps: Deps, actor: Account, gb: Gb, name: string): Promise<Gb> {
  const slug = await freeSlug(deps, name);
  const position = await firstPosition(deps);
  return deps.db.transaction(async (tx) => {
    const [copy] = await tx
      .insert(gbs)
      .values({
        slug,
        name,
        description: gb.description,
        nameEn: null,
        descriptionEn: gb.descriptionEn,
        currency: gb.currency,
        status: 'draft',
        visibility: gb.visibility,
        privateMode: gb.privateMode,
        minUnits: gb.minUnits,
        terms: gb.terms,
        termsEn: gb.termsEn,
        autoCancelHours: gb.autoCancelHours,
        position,
        createdBy: actor.isRoot ? null : actor.id,
      })
      .returning();
    if (!copy) throw new Error('GB not copied');
    const zones = await tx.select().from(shippingZones).where(eq(shippingZones.gbId, gb.id));
    if (zones.length > 0) {
      await tx
        .insert(shippingZones)
        .values(zones.map(({ id: _id, gbId: _gb, ...z }) => ({ ...z, gbId: copy.id })));
    }
    const methods = await tx.select().from(paymentMethods).where(eq(paymentMethods.gbId, gb.id));
    if (methods.length > 0) {
      await tx
        .insert(paymentMethods)
        .values(methods.map(({ id: _id, gbId: _gb, ...m }) => ({ ...m, gbId: copy.id })));
    }
    const team = await tx.select().from(gbAdmins).where(eq(gbAdmins.gbId, gb.id));
    if (team.length > 0) {
      await tx
        .insert(gbAdmins)
        .values(
          team.map((a) => ({
            gbId: copy.id,
            accountId: a.accountId,
            addedBy: actor.isRoot ? null : actor.id,
          })),
        );
    }
    const lists = await tx.select().from(accessEntries).where(eq(accessEntries.gbId, gb.id));
    if (lists.length > 0) {
      await tx.insert(accessEntries).values(
        lists.map((e) => ({
          kind: e.kind,
          gbId: copy.id,
          accountId: e.accountId,
          note: e.note,
          addedBy: actor.isRoot ? null : actor.id,
        })),
      );
    }
    await copyProducts(tx, gb.id, copy.id);
    return copy;
  });
}
