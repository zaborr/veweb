import { describe, expect, it } from 'vitest';
import { centsToUnits, checkEvmTransfer, checkSolanaTransfer, type Fetch } from './index';

const USDC_BASE = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const WALLET = '0x1111111111111111111111111111111111111111';
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

/** A fake RPC node answering by method name. */
function rpc(answers: Record<string, unknown>): Fetch {
  return (async (_url: string, init?: RequestInit) => {
    const { method } = JSON.parse(String(init?.body)) as { method: string };
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: answers[method] ?? null }));
  }) as Fetch;
}

const topicFor = (address: string) => `0x${'0'.repeat(24)}${address.slice(2).toLowerCase()}`;

describe('checkEvmTransfer', () => {
  const receipt = (status = '0x1') => ({
    status,
    blockNumber: '0x64',
    logs: [
      {
        address: USDC_BASE.toLowerCase(),
        topics: [TRANSFER, topicFor(WALLET), topicFor(WALLET)],
        data: '0x2aea540',
      },
      // Another token to the same wallet: not counted.
      {
        address: '0xdeadbeef00000000000000000000000000000000',
        topics: [TRANSFER, topicFor(WALLET), topicFor(WALLET)],
        data: '0x1',
      },
    ],
  });

  it('adds up the token sent to the wallet once confirmed', async () => {
    const fetchImpl = rpc({
      eth_getTransactionReceipt: receipt(),
      eth_blockNumber: '0x70',
      eth_getBlockByNumber: { timestamp: '0x6750a000' },
    });
    const result = await checkEvmTransfer('http://rpc', '0xabc', USDC_BASE, WALLET, 10, fetchImpl);
    expect(result).toEqual({ state: 'ok', timestamp: 0x6750a000, amount: 45_000_000n });
  });

  it('waits for confirmations and reports failures', async () => {
    const young = rpc({ eth_getTransactionReceipt: receipt(), eth_blockNumber: '0x65' });
    expect(await checkEvmTransfer('http://rpc', '0xabc', USDC_BASE, WALLET, 10, young)).toEqual({
      state: 'pending',
    });
    const missing = rpc({});
    expect(await checkEvmTransfer('http://rpc', '0xabc', USDC_BASE, WALLET, 10, missing)).toEqual({
      state: 'pending',
    });
    const reverted = rpc({ eth_getTransactionReceipt: receipt('0x0') });
    expect(await checkEvmTransfer('http://rpc', '0xabc', USDC_BASE, WALLET, 10, reverted)).toEqual({
      state: 'failed',
    });
  });
});

describe('checkSolanaTransfer', () => {
  const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const owner = 'Wa11etWa11etWa11etWa11etWa11etWa11etWa11et';

  it('counts what the wallet received', async () => {
    const fetchImpl = rpc({
      getTransaction: {
        blockTime: 1_733_000_000,
        meta: {
          err: null,
          preTokenBalances: [{ mint, owner, uiTokenAmount: { amount: '1000000' } }],
          postTokenBalances: [{ mint, owner, uiTokenAmount: { amount: '46000000' } }],
        },
      },
    });
    expect(await checkSolanaTransfer('http://rpc', 'sig', mint, owner, fetchImpl)).toEqual({
      state: 'ok',
      timestamp: 1_733_000_000,
      amount: 45_000_000n,
    });
  });

  it('reports a failed transaction', async () => {
    const fetchImpl = rpc({ getTransaction: { blockTime: 1, meta: { err: { InstructionError: [] } } } });
    expect(await checkSolanaTransfer('http://rpc', 'sig', mint, owner, fetchImpl)).toEqual({
      state: 'failed',
    });
  });
});

describe('centsToUnits', () => {
  it('turns cents into 6-decimal token units', () => {
    expect(centsToUnits(4500)).toBe(45_000_000n);
    expect(centsToUnits(1)).toBe(10_000n);
  });
});
