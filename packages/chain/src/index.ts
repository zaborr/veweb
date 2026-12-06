export type Chain = 'base' | 'ethereum' | 'solana';
export type Token = 'USDC' | 'EURC';
export type Fetch = typeof fetch;

/** What the chain says about a transaction, from the wallet's point of view. */
export type TxCheck =
  /** Not found yet, or not confirmed enough: try again later. */
  | { state: 'pending' }
  /** Included but failed. */
  | { state: 'failed' }
  /** Confirmed: block time (seconds) and token units the wallet received. */
  | { state: 'ok'; timestamp: number; amount: bigint };

/** Official contracts (EVM) and mints (Solana) by Circle. Both tokens use 6 decimals. */
export const TOKEN_CONTRACTS: Record<Chain, Record<Token, string>> = {
  base: {
    USDC: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    EURC: '0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42',
  },
  ethereum: {
    USDC: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    EURC: '0x1aBaEA1f7C830bD89Acc67eC4af516284b1bC33c',
  },
  solana: {
    USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    EURC: 'HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr',
  },
};
export const TOKEN_DECIMALS = 6;

/** Blocks on top before an EVM payment counts. */
export const MIN_CONFIRMATIONS: Record<'base' | 'ethereum', number> = { base: 10, ethereum: 6 };

export const familyOf = (chain: Chain) => (chain === 'solana' ? 'solana' : 'evm');

/** Cents of a currency to token units (6 decimals): 4500 → 45 000 000. */
export const centsToUnits = (cents: number) => BigInt(cents) * 10n ** BigInt(TOKEN_DECIMALS - 2);

/** Minimal JSON-RPC 2.0 call. Throws on transport or RPC errors. */
export async function jsonRpc<T>(
  url: string,
  method: string,
  params: unknown[],
  fetchImpl: Fetch = fetch,
): Promise<T> {
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`);
  const body = (await res.json()) as { result?: T; error?: { message?: string } };
  if (body.error) throw new Error(`${method}: ${body.error.message ?? 'RPC error'}`);
  return body.result as T;
}

/** keccak256("Transfer(address,address,uint256)"): the ERC-20 transfer event. */
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

interface Receipt {
  status: string;
  blockNumber: string;
  logs: { address: string; topics: string[]; data: string }[];
}

/** Units of `token` that `txHash` sent to `to`, once it has enough blocks on top. */
export async function checkEvmTransfer(
  rpcUrl: string,
  txHash: string,
  token: string,
  to: string,
  minConfirmations: number,
  fetchImpl: Fetch = fetch,
): Promise<TxCheck> {
  const receipt = await jsonRpc<Receipt | null>(rpcUrl, 'eth_getTransactionReceipt', [txHash], fetchImpl);
  if (!receipt) return { state: 'pending' };
  if (receipt.status !== '0x1') return { state: 'failed' };
  const latest = BigInt(await jsonRpc<string>(rpcUrl, 'eth_blockNumber', [], fetchImpl));
  if (latest - BigInt(receipt.blockNumber) + 1n < BigInt(minConfirmations)) return { state: 'pending' };
  const header = await jsonRpc<{ timestamp: string } | null>(
    rpcUrl,
    'eth_getBlockByNumber',
    [receipt.blockNumber, false],
    fetchImpl,
  );
  if (!header) return { state: 'pending' };
  const contract = token.toLowerCase();
  const recipient = to.toLowerCase().replace(/^0x/, '');
  let amount = 0n;
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== contract) continue;
    if (log.topics[0]?.toLowerCase() !== TRANSFER_TOPIC) continue;
    if ((log.topics[2]?.toLowerCase() ?? '').slice(-40) !== recipient) continue;
    amount += BigInt(log.data === '0x' ? 0 : log.data);
  }
  return { state: 'ok', timestamp: Number(BigInt(header.timestamp)), amount };
}

interface TokenBalance {
  mint: string;
  owner?: string;
  uiTokenAmount: { amount: string };
}

interface SolanaTx {
  blockTime: number | null;
  meta: { err: unknown; preTokenBalances?: TokenBalance[]; postTokenBalances?: TokenBalance[] } | null;
}

const balanceOf = (list: TokenBalance[] | undefined, mint: string, owner: string) =>
  (list ?? [])
    .filter((b) => b.mint === mint && b.owner === owner)
    .reduce((sum, b) => sum + BigInt(b.uiTokenAmount.amount), 0n);

/** Units of `mint` the wallet `owner` received in the finalized transaction `signature`. */
export async function checkSolanaTransfer(
  rpcUrl: string,
  signature: string,
  mint: string,
  owner: string,
  fetchImpl: Fetch = fetch,
): Promise<TxCheck> {
  const tx = await jsonRpc<SolanaTx | null>(
    rpcUrl,
    'getTransaction',
    [signature, { encoding: 'jsonParsed', commitment: 'finalized', maxSupportedTransactionVersion: 0 }],
    fetchImpl,
  );
  if (!tx?.meta || tx.blockTime === null) return { state: 'pending' };
  if (tx.meta.err !== null) return { state: 'failed' };
  const received =
    balanceOf(tx.meta.postTokenBalances, mint, owner) - balanceOf(tx.meta.preTokenBalances, mint, owner);
  return { state: 'ok', timestamp: tx.blockTime, amount: received > 0n ? received : 0n };
}

export interface RpcUrls {
  base: string;
  ethereum: string;
  solana: string;
}

/** Checks a transfer of `token` to `wallet` on any supported chain. */
export function checkTransfer(
  rpc: RpcUrls,
  chain: Chain,
  token: Token,
  txHash: string,
  wallet: string,
  fetchImpl: Fetch = fetch,
): Promise<TxCheck> {
  const contract = TOKEN_CONTRACTS[chain][token];
  if (chain === 'solana') return checkSolanaTransfer(rpc.solana, txHash, contract, wallet, fetchImpl);
  return checkEvmTransfer(rpc[chain], txHash, contract, wallet, MIN_CONFIRMATIONS[chain], fetchImpl);
}
