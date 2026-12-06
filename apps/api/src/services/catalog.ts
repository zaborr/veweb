import { categories, files, priceTiers, products, productVariants } from '@veweb/db';
import { localized, tierProblems, type Lang } from '@veweb/domain';
import { and, asc, eq, inArray, notInArray } from 'drizzle-orm';
import type { Deps } from '../context';
import { ApiError } from '../lib/errors';

export interface TierInput {
  minQuantity: number;
  unitPriceCents: number;
}

export interface VariantInput {
  id?: string | undefined;
  name: string;
  priceCents: number;
  stock: number | null;
  tiers: TierInput[];
}

export interface ProductInput {
  name: string;
  description: string;
  nameEn?: string | null | undefined;
  descriptionEn?: string | null | undefined;
  categoryId: string | null;
  imageFileId: string | null;
  visible: boolean;
  position?: number | undefined;
  variants: VariantInput[];
}

/**
 * The catalogue of a GB. Customers get visible products and active versions
 * only, with names in their language; admins get everything, with the flags
 * and both languages.
 */
export async function catalogOf(deps: Deps, gbId: string, forCustomer: boolean, lang: Lang = 'es') {
  const cats = await deps.db
    .select()
    .from(categories)
    .where(eq(categories.gbId, gbId))
    .orderBy(asc(categories.position), asc(categories.name));
  const prods = await deps.db
    .select()
    .from(products)
    .where(forCustomer ? and(eq(products.gbId, gbId), eq(products.visible, true)) : eq(products.gbId, gbId))
    .orderBy(asc(products.position), asc(products.name));
  const ids = prods.map((p) => p.id);
  const variants =
    ids.length === 0
      ? []
      : await deps.db
          .select()
          .from(productVariants)
          .where(
            forCustomer
              ? and(inArray(productVariants.productId, ids), eq(productVariants.active, true))
              : inArray(productVariants.productId, ids),
          )
          .orderBy(asc(productVariants.position));
  const variantIds = variants.map((v) => v.id);
  const tiers =
    variantIds.length === 0
      ? []
      : await deps.db
          .select()
          .from(priceTiers)
          .where(inArray(priceTiers.variantId, variantIds))
          .orderBy(asc(priceTiers.minQuantity));

  const items = prods
    .map((p) => ({
      id: p.id,
      categoryId: p.categoryId,
      ...(forCustomer
        ? {
            name: localized(lang, p.name, p.nameEn),
            description: localized(lang, p.description, p.descriptionEn),
          }
        : { name: p.name, description: p.description, nameEn: p.nameEn, descriptionEn: p.descriptionEn }),
      imageUrl: p.imageFileId ? `/api/files/${p.imageFileId}` : null,
      imageFileId: p.imageFileId,
      visible: p.visible,
      position: p.position,
      variants: variants
        .filter((v) => v.productId === p.id)
        .map((v) => ({
          id: v.id,
          name: v.name,
          priceCents: v.priceCents,
          stock: v.stock,
          active: v.active,
          tiers: tiers
            .filter((t) => t.variantId === v.id)
            .map((t) => ({ minQuantity: t.minQuantity, unitPriceCents: t.unitPriceCents })),
        })),
    }))
    // A product whose versions are all removed has nothing to buy.
    .filter((p) => !forCustomer || p.variants.length > 0);

  return {
    categories: cats.map((c) =>
      forCustomer
        ? { id: c.id, name: localized(lang, c.name, c.nameEn), position: c.position }
        : { id: c.id, name: c.name, nameEn: c.nameEn, position: c.position },
    ),
    products: items,
  };
}

function checkVariants(variants: VariantInput[]) {
  const fields: Record<string, string> = {};
  variants.forEach((v, i) => {
    const problems = tierProblems(
      v.priceCents,
      v.tiers.map((t) => ({ minQuantity: t.minQuantity, unitPrice: t.unitPriceCents })),
    );
    if (problems[0]) fields[`variants.${i}.tiers`] = problems[0];
  });
  const first = Object.values(fields)[0];
  if (first) throw ApiError.badRequest('bad_tiers', first, fields);
}

/** Creates or replaces a product with its versions and quantity discounts. */
export async function saveProduct(deps: Deps, gbId: string, input: ProductInput, productId?: string) {
  checkVariants(input.variants);
  if (input.categoryId) {
    const [cat] = await deps.db
      .select({ id: categories.id })
      .from(categories)
      .where(and(eq(categories.id, input.categoryId), eq(categories.gbId, gbId)));
    if (!cat)
      throw ApiError.badRequest('bad_category', 'Esa categoría no es de este GB.', {
        categoryId: 'Elige una categoría de la lista.',
      });
  }
  if (input.imageFileId) {
    const [file] = await deps.db
      .select({ id: files.id })
      .from(files)
      .where(and(eq(files.id, input.imageFileId), eq(files.gbId, gbId), eq(files.kind, 'image')));
    if (!file) throw ApiError.badRequest('bad_image', 'Esa imagen no es de este GB. Súbela de nuevo.');
  }

  return deps.db.transaction(async (tx) => {
    const values = {
      name: input.name,
      description: input.description,
      ...(input.nameEn === undefined ? {} : { nameEn: input.nameEn }),
      ...(input.descriptionEn === undefined ? {} : { descriptionEn: input.descriptionEn }),
      categoryId: input.categoryId,
      imageFileId: input.imageFileId,
      visible: input.visible,
      ...(input.position === undefined ? {} : { position: input.position }),
      updatedAt: deps.now(),
    };
    let id = productId;
    if (id) {
      const [updated] = await tx
        .update(products)
        .set(values)
        .where(and(eq(products.id, id), eq(products.gbId, gbId)))
        .returning({ id: products.id });
      if (!updated) throw ApiError.notFound('Este producto no existe.');
    } else {
      const [created] = await tx
        .insert(products)
        .values({ ...values, gbId })
        .returning({ id: products.id });
      id = created?.id;
      if (!id) throw new Error('Product not created');
    }

    const existing = await tx
      .select({ id: productVariants.id })
      .from(productVariants)
      .where(eq(productVariants.productId, id));
    const known = new Set(existing.map((v) => v.id));
    const kept: string[] = [];

    for (const [position, v] of input.variants.entries()) {
      const variantValues = {
        name: v.name,
        priceCents: v.priceCents,
        stock: v.stock,
        position,
        active: true,
      };
      let variantId: string | undefined;
      if (v.id && known.has(v.id)) {
        variantId = v.id;
        await tx.update(productVariants).set(variantValues).where(eq(productVariants.id, variantId));
      } else {
        const [created] = await tx
          .insert(productVariants)
          .values({ ...variantValues, productId: id })
          .returning({ id: productVariants.id });
        variantId = created?.id;
      }
      if (!variantId) throw new Error('Variant not saved');
      kept.push(variantId);
      await tx.delete(priceTiers).where(eq(priceTiers.variantId, variantId));
      if (v.tiers.length > 0) {
        await tx.insert(priceTiers).values(v.tiers.map((t) => ({ ...t, variantId })));
      }
    }
    // Versions left out are switched off, not deleted: past orders point at them.
    await tx
      .update(productVariants)
      .set({ active: false })
      .where(and(eq(productVariants.productId, id), notInArray(productVariants.id, kept)));
    return id;
  });
}

export async function deleteProduct(deps: Deps, gbId: string, productId: string): Promise<void> {
  const removed = await deps.db
    .delete(products)
    .where(and(eq(products.id, productId), eq(products.gbId, gbId)))
    .returning({ id: products.id });
  if (removed.length === 0) throw ApiError.notFound('Este producto no existe.');
}
