import { formatCents } from '@veweb/domain';

const SYMBOL: Record<string, string> = { USD: '$', EUR: '€' };

/** 4500, "USD" → "45,00 $". */
export function money(cents: number, currency = 'USD'): string {
  return `${formatCents(cents)} ${SYMBOL[currency] ?? currency}`;
}

/** "2026-12-20T…" → "20 de diciembre". */
export function day(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('es-ES', { day: 'numeric', month: 'long' });
}

/** A tier line in plain words: "Desde 5 unidades: 40,00 $ cada una". */
export function tierText(minQuantity: number, unitPriceCents: number, currency: string): string {
  return `Desde ${minQuantity} unidades: ${money(unitPriceCents, currency)} cada una`;
}
