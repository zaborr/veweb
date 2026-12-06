import { describe, expect, it } from 'vitest';
import { money, tierText } from './format';

describe('format', () => {
  it('writes amounts with the currency sign after them', () => {
    expect(money(4500)).toBe('45,00 $');
    expect(money(486000, 'EUR')).toBe('4.860,00 €');
  });

  it('writes a quantity discount as a sentence', () => {
    expect(tierText(5, 4000, 'USD')).toBe('Desde 5 unidades: 40,00 $ cada una');
  });
});
