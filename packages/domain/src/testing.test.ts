import { describe, expect, it } from 'vitest';
import { coveredTiers, drawWinner, missingForNextTier } from './testing';

const tiers = [
  { name: 'Pureza', costCents: 30000 },
  { name: 'Metales', costCents: 20000 },
  { name: 'Esterilidad', costCents: 25000 },
];

describe('testing pot', () => {
  it('covers tiers in order', () => {
    expect(coveredTiers(0, tiers)).toBe(0);
    expect(coveredTiers(29999, tiers)).toBe(0);
    expect(coveredTiers(30000, tiers)).toBe(1);
    expect(coveredTiers(55000, tiers)).toBe(2);
    expect(coveredTiers(100000, tiers)).toBe(3);
  });

  it('says what the next tier still needs', () => {
    expect(missingForNextTier(10000, tiers)).toBe(20000);
    expect(missingForNextTier(30000, tiers)).toBe(20000);
    expect(missingForNextTier(75000, tiers)).toBe(0);
  });
});

describe('drawWinner', () => {
  const block = '00000000000000000002a7c4c1e48d76c5a37902165a270156b7a8d72728a054';

  it('is the block hash modulo the number of candidates', () => {
    const candidates = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    const expected = Number(BigInt(`0x${block}`) % 7n);
    expect(drawWinner(block, candidates)).toBe(candidates[expected]);
    expect(drawWinner(block.toUpperCase(), candidates)).toBe(candidates[expected]);
  });

  it('refuses a bad block or an empty list', () => {
    expect(() => drawWinner('xyz', ['a'])).toThrow();
    expect(() => drawWinner(block, [])).toThrow();
  });
});
