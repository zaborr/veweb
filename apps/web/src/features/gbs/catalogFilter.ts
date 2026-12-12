import type { Product } from './api';

export type CatalogOrder = 'gb' | 'name' | 'price';

/** Lower case, without accents: "Péptido" finds "peptido" and the other way round. */
function plain(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

function cheapest(p: Product): number {
  const prices = p.variants.filter((v) => v.active).map((v) => v.priceCents);
  return prices.length ? Math.min(...prices) : Number.POSITIVE_INFINITY;
}

/**
 * The products to show: those of the category, that hold every word searched
 * (in the name, the description or a version), in the order chosen.
 */
export function filterCatalog(
  products: Product[],
  { category, search, order }: { category: string | null; search: string; order: CatalogOrder },
): Product[] {
  const words = plain(search).split(/\s+/).filter(Boolean);
  const shown = products.filter((p) => {
    if (category && p.categoryId !== category) return false;
    if (words.length === 0) return true;
    const text = plain([p.name, p.description, ...p.variants.map((v) => v.name)].join(' '));
    return words.every((w) => text.includes(w));
  });
  if (order === 'name') {
    return [...shown].sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
    );
  }
  if (order === 'price') return [...shown].sort((a, b) => cheapest(a) - cheapest(b));
  return shown;
}
