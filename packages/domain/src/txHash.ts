/** The families of blockchains veweb checks payments on. */
export type ChainFamily = 'evm' | 'solana';

const EVM_TX = /^0x[0-9a-f]{64}$/;
/** Base58 alphabet (no 0, O, I, l). A signature is 64 bytes: 86–88 characters. */
const SOLANA_SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;

export type TxHashResult = { ok: true; hash: string } | { ok: false; reason: 'empty' | 'format' };

/**
 * The one canonical spelling of a transaction id, used to store it and to
 * detect a payment used twice.
 *
 * - EVM hashes are hexadecimal, where case means nothing: `0xAB…` and `0xab…`
 *   are the same transaction, so they are lowercased. Without this, changing
 *   the case of one letter would let a payment pay a second order.
 * - Solana signatures are base58, where case is part of the value: they are
 *   kept as typed (a changed letter is a different, almost surely missing,
 *   signature).
 *
 * Spaces and line breaks pasted around or inside the value are removed.
 */
export function normalizeTxHash(family: ChainFamily, raw: string): TxHashResult {
  const compact = raw.replace(/\s+/g, '');
  if (compact === '') return { ok: false, reason: 'empty' };
  if (family === 'evm') {
    const lower = compact.toLowerCase();
    const hash = lower.startsWith('0x') ? lower : `0x${lower}`;
    return EVM_TX.test(hash) ? { ok: true, hash } : { ok: false, reason: 'format' };
  }
  return SOLANA_SIGNATURE.test(compact) ? { ok: true, hash: compact } : { ok: false, reason: 'format' };
}

/** Key under which a used transaction is remembered: one per chain and hash. */
export function usedTxKey(chain: string, family: ChainFamily, raw: string): string | null {
  const result = normalizeTxHash(family, raw);
  return result.ok ? `${chain}:${result.hash}` : null;
}
