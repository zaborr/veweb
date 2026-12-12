import { describe, expect, it } from 'vitest';
import type { Product } from './api';
import { filterCatalog } from './catalogFilter';

const product = (name: string, extra: Partial<Product> = {}): Product => ({
  id: name,
  categoryId: null,
  name,
  description: '',
  imageUrl: null,
  imageFileId: null,
  visible: true,
  position: 0,
  variants: [{ id: `${name}-v`, name: '10 mg', priceCents: 1000, stock: null, active: true, tiers: [] }],
  ...extra,
});

const all = { category: null, search: '', order: 'gb' as const };

describe('filterCatalog', () => {
  const list = [
    product('Tirzepatida', { categoryId: 'a' }),
    product('BPC-157', {
      categoryId: 'b',
      variants: [{ id: 'x', name: '5 mg', priceCents: 500, stock: null, active: true, tiers: [] }],
    }),
    product('Ácido hialurónico', { description: 'Viales' }),
    product('Retatrutide 20', { categoryId: 'a' }),
    product('Retatrutide 5', { categoryId: 'a' }),
  ];

  it('keeps the GB order when nothing is chosen', () => {
    expect(filterCatalog(list, all).map((p) => p.name)).toEqual(list.map((p) => p.name));
  });

  it('finds words anywhere, ignoring case and accents', () => {
    expect(filterCatalog(list, { ...all, search: 'acido' }).map((p) => p.name)).toEqual([
      'Ácido hialurónico',
    ]);
    expect(filterCatalog(list, { ...all, search: 'viales' }).map((p) => p.name)).toEqual([
      'Ácido hialurónico',
    ]);
    expect(filterCatalog(list, { ...all, search: 'bpc 5 mg' }).map((p) => p.name)).toEqual(['BPC-157']);
    expect(filterCatalog(list, { ...all, search: 'nada' })).toEqual([]);
  });

  it('sorts by name, with numbers in their natural order', () => {
    expect(filterCatalog(list, { ...all, order: 'name' }).map((p) => p.name)).toEqual([
      'Ácido hialurónico',
      'BPC-157',
      'Retatrutide 5',
      'Retatrutide 20',
      'Tirzepatida',
    ]);
  });

  it('sorts by the cheapest version and keeps the category', () => {
    expect(filterCatalog(list, { ...all, order: 'price' })[0]?.name).toBe('BPC-157');
    expect(filterCatalog(list, { ...all, category: 'a', order: 'name' }).map((p) => p.name)).toEqual([
      'Retatrutide 5',
      'Retatrutide 20',
      'Tirzepatida',
    ]);
  });
});
