import { describe, expect, it } from 'vitest';
import { normalizeTxHash, usedTxKey } from './txHash';

const evm = '0x' + 'ab12'.repeat(16);
const solana = '5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW';

describe('normalizeTxHash (EVM)', () => {
  it('lowercases, so a changed letter case is the same payment', () => {
    const upper = normalizeTxHash('evm', evm.toUpperCase().replace('0X', '0x'));
    const lower = normalizeTxHash('evm', evm);
    expect(upper).toEqual({ ok: true, hash: evm });
    expect(lower).toEqual(upper);
    expect(normalizeTxHash('evm', '0X' + evm.slice(2).toUpperCase())).toEqual({ ok: true, hash: evm });
  });

  it('removes pasted spaces and adds a missing 0x', () => {
    expect(normalizeTxHash('evm', `  ${evm}\n`)).toEqual({ ok: true, hash: evm });
    expect(normalizeTxHash('evm', evm.slice(2))).toEqual({ ok: true, hash: evm });
  });

  it('refuses what is not a hash', () => {
    expect(normalizeTxHash('evm', '')).toEqual({ ok: false, reason: 'empty' });
    expect(normalizeTxHash('evm', evm.slice(0, -1))).toEqual({ ok: false, reason: 'format' });
    expect(normalizeTxHash('evm', evm.slice(0, -1) + 'g')).toEqual({ ok: false, reason: 'format' });
  });
});

describe('normalizeTxHash (Solana)', () => {
  it('keeps the case, which is part of a signature', () => {
    expect(normalizeTxHash('solana', solana)).toEqual({ ok: true, hash: solana });
    const changed = solana.replace('V', 'v');
    expect(normalizeTxHash('solana', changed)).toEqual({ ok: true, hash: changed });
    expect(changed).not.toBe(solana);
  });

  it('refuses characters outside base58', () => {
    expect(normalizeTxHash('solana', solana.replace('5', '0'))).toEqual({ ok: false, reason: 'format' });
    expect(normalizeTxHash('solana', 'abc')).toEqual({ ok: false, reason: 'format' });
  });
});

describe('usedTxKey', () => {
  it('is the same key for both spellings of an EVM hash on one chain', () => {
    expect(usedTxKey('base', 'evm', evm.toUpperCase().replace('0X', '0x'))).toBe(`base:${evm}`);
    expect(usedTxKey('base', 'evm', evm)).toBe(`base:${evm}`);
    expect(usedTxKey('ethereum', 'evm', evm)).toBe(`ethereum:${evm}`);
  });

  it('is null for an invalid hash', () => {
    expect(usedTxKey('base', 'evm', 'nope')).toBeNull();
  });
});
