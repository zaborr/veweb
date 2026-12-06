export interface TestingTier {
  name: string;
  costCents: number;
}

/** How many tiers the pot pays for, in order (a tier needs all before it). */
export function coveredTiers(potCents: number, tiers: readonly TestingTier[]): number {
  let left = potCents;
  let covered = 0;
  for (const tier of tiers) {
    if (left < tier.costCents) break;
    left -= tier.costCents;
    covered += 1;
  }
  return covered;
}

/** What the pot still needs for the next tier, or 0 when every tier is paid. */
export function missingForNextTier(potCents: number, tiers: readonly TestingTier[]): number {
  const covered = coveredTiers(potCents, tiers);
  if (covered >= tiers.length) return 0;
  const needed = tiers.slice(0, covered + 1).reduce((sum, t) => sum + t.costCents, 0);
  return needed - potCents;
}

/** A Bitcoin block hash: 64 hexadecimal characters. */
export const BLOCK_HASH = /^[0-9a-f]{64}$/;

/**
 * The donor of a draw: the block hash read as a number, modulo the number of
 * candidates, picks one from the list in its published order. Anyone with the
 * list and the block can repeat it.
 */
export function drawWinner(blockHash: string, candidates: readonly string[]): string {
  const hash = blockHash.trim().toLowerCase();
  if (!BLOCK_HASH.test(hash)) throw new Error('Not a block hash');
  if (candidates.length === 0) throw new Error('No candidates');
  const index = Number(BigInt(`0x${hash}`) % BigInt(candidates.length));
  const winner = candidates[index];
  if (winner === undefined) throw new Error('No winner');
  return winner;
}
