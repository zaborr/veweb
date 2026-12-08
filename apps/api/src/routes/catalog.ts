import { categories, products } from '@veweb/db';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { requireElevated } from '../auth/guards';
import { requireAccount } from '../auth/session';
import type { AppEnv } from '../context';
import { ApiError } from '../lib/errors';
import { idParam, readBody } from '../lib/validate';
import { orderBody } from '../lib/order';
import { catalogCsv, copyProducts, importCatalog } from '../services/catalogTools';
import { audit } from '../services/audit';
import { catalogOf, deleteProduct, saveProduct } from '../services/catalog';
import { readImage, saveImage } from '../services/files';
import { managedGb } from '../services/gbs';

const cents = z
  .number({ error: 'Escribe un precio.' })
  .int('El precio va en céntimos.')
  .positive('El precio tiene que ser mayor que cero.')
  .max(100_000_000);

/** An optional English text: blank becomes null, left out stays as it was. */
const english = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v === undefined ? undefined : v || null));

const productBody = z.object({
  name: z.string().trim().min(1, 'Escribe el nombre del producto.').max(120),
  description: z.string().trim().max(2000).default(''),
  /** English versions; empty means "the Spanish one". */
  nameEn: english(120),
  descriptionEn: english(2000),
  categoryId: z.uuid().nullable().default(null),
  imageFileId: z.uuid().nullable().default(null),
  visible: z.boolean().default(true),
  position: z.number().int().min(0).optional(),
  variants: z
    .array(
      z.object({
        id: z.uuid().optional(),
        name: z.string().trim().min(1, 'Escribe el nombre de la versión.').max(80),
        priceCents: cents,
        stock: z.number().int().min(0, 'El stock no puede ser negativo.').nullable().default(null),
        tiers: z
          .array(z.object({ minQuantity: z.number().int(), unitPriceCents: cents }))
          .max(10, 'Como mucho 10 tramos.')
          .default([]),
      }),
    )
    .min(1, 'El producto necesita al menos una versión con su precio.')
    .max(30),
});

const categoryBody = z.object({
  name: z.string().trim().min(1, 'Escribe el nombre de la categoría.').max(60),
  nameEn: english(60),
  position: z.number().int().min(0).optional(),
});

/** The catalogue as GB admins edit it (under /staff, app code required). */
export function staffCatalogRoutes() {
  const app = new Hono<AppEnv>();

  app.use('/*', async (c, next) => {
    requireElevated(c);
    await next();
  });

  app.get('/gbs/:id/catalog', async (c) => {
    const deps = c.get('deps');
    const gb = await managedGb(deps, requireElevated(c), idParam(c.req.param('id')));
    return c.json(await catalogOf(deps, gb.id, false));
  });

  /** The catalogue as CSV: one row per version, to edit in a spreadsheet and bring back. */
  app.get('/gbs/:id/catalog.csv', async (c) => {
    const deps = c.get('deps');
    const gb = await managedGb(deps, requireElevated(c), idParam(c.req.param('id')));
    return c.body(new Uint8Array(await catalogCsv(deps, gb)), 200, {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${gb.slug}-catalogo.csv"`,
      'cache-control': 'no-store',
    });
  });

  /** Adds the products of a CSV. With «probar» it only says what it would do. */
  app.post('/gbs/:id/catalog/import', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const body = await readBody(c, z.object({ csv: z.string().max(2_000_000), write: z.boolean() }));
    const report = await importCatalog(deps, gb, body.csv, body.write);
    if (body.write)
      await audit(deps, actor, 'catalog.import', { gbId: gb.id, details: { products: report.products } });
    return c.json({ report });
  });

  /** Copies products from another GB this person runs. */
  app.post('/gbs/:id/catalog/copy', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const body = await readBody(
      c,
      z.object({ fromGbId: z.uuid(), productIds: z.array(z.uuid()).max(1000).optional() }),
    );
    const from = await managedGb(deps, actor, body.fromGbId);
    if (from.id === gb.id) throw ApiError.badRequest('same_gb', 'Elige otro GB.');
    const copied = await deps.db.transaction((tx) => copyProducts(tx, from.id, gb.id, body.productIds));
    await audit(deps, actor, 'catalog.copy', { gbId: gb.id, details: { from: from.id, copied } });
    return c.json({ copied });
  });

  /** New order of the categories or the products: the ids from first to last. */
  for (const [path, table] of [
    ['categories', categories],
    ['products', products],
  ] as const) {
    app.put(`/gbs/:id/${path}/order`, async (c) => {
      const deps = c.get('deps');
      const gb = await managedGb(deps, requireElevated(c), idParam(c.req.param('id')));
      const { ids } = await readBody(c, orderBody);
      await deps.db.transaction(async (tx) => {
        for (const [position, id] of ids.entries()) {
          await tx
            .update(table)
            .set({ position })
            .where(and(eq(table.id, id), eq(table.gbId, gb.id)));
        }
      });
      return c.body(null, 204);
    });
  }

  app.post('/gbs/:id/categories', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const body = await readBody(c, categoryBody);
    const [cat] = await deps.db
      .insert(categories)
      .values({ gbId: gb.id, name: body.name, nameEn: body.nameEn, position: body.position ?? 0 })
      .returning();
    await audit(deps, actor, 'category.create', { gbId: gb.id, type: 'category', id: cat?.id });
    return c.json({ category: cat }, 201);
  });

  app.patch('/gbs/:id/categories/:categoryId', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const body = await readBody(c, categoryBody.partial());
    const [cat] = await deps.db
      .update(categories)
      .set(body)
      .where(and(eq(categories.id, idParam(c.req.param('categoryId'))), eq(categories.gbId, gb.id)))
      .returning();
    if (!cat) throw ApiError.notFound('Esta categoría no existe.');
    return c.json({ category: cat });
  });

  app.delete('/gbs/:id/categories/:categoryId', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    // Its products stay, without a category.
    const removed = await deps.db
      .delete(categories)
      .where(and(eq(categories.id, idParam(c.req.param('categoryId'))), eq(categories.gbId, gb.id)))
      .returning({ id: categories.id });
    if (removed.length === 0) throw ApiError.notFound('Esta categoría no existe.');
    await audit(deps, actor, 'category.delete', { gbId: gb.id, type: 'category', id: removed[0]?.id });
    return c.body(null, 204);
  });

  app.post('/gbs/:id/products', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const body = await readBody(c, productBody);
    const id = await saveProduct(deps, gb.id, body);
    await audit(deps, actor, 'product.create', { gbId: gb.id, type: 'product', id });
    return c.json({ id }, 201);
  });

  app.put('/gbs/:id/products/:productId', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const body = await readBody(c, productBody);
    const id = await saveProduct(deps, gb.id, body, idParam(c.req.param('productId')));
    await audit(deps, actor, 'product.update', { gbId: gb.id, type: 'product', id });
    return c.json({ id });
  });

  app.delete('/gbs/:id/products/:productId', async (c) => {
    const deps = c.get('deps');
    const actor = requireElevated(c);
    const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
    const productId = idParam(c.req.param('productId'));
    await deleteProduct(deps, gb.id, productId);
    await audit(deps, actor, 'product.delete', { gbId: gb.id, type: 'product', id: productId });
    return c.body(null, 204);
  });

  /** One image per request, as multipart form data with a `file` field. */
  app.post(
    '/gbs/:id/images',
    bodyLimit({
      maxSize: 6 * 1024 * 1024,
      onError: () => {
        throw ApiError.badRequest('file_too_big', 'La imagen pesa demasiado: el máximo son 5 MB.');
      },
    }),
    async (c) => {
      const deps = c.get('deps');
      const actor = requireElevated(c);
      const gb = await managedGb(deps, actor, idParam(c.req.param('id')));
      const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
      const file = form.file;
      if (!(file instanceof File)) throw ApiError.badRequest('no_file', 'Elige una foto para subir.');
      const row = await saveImage(deps, actor, gb.id, new Uint8Array(await file.arrayBuffer()));
      return c.json({ id: row.id, url: `/api/files/${row.id}` }, 201);
    },
  );

  return app;
}

/** Product images, for any signed-in account. */
export function fileRoutes() {
  const app = new Hono<AppEnv>();
  app.get('/:id', async (c) => {
    requireAccount(c);
    const { row, bytes } = await readImage(c.get('deps'), idParam(c.req.param('id')));
    return c.body(new Uint8Array(bytes), 200, {
      'content-type': row.mime,
      'cache-control': 'private, max-age=86400',
      'content-disposition': 'inline',
    });
  });
  return app;
}
