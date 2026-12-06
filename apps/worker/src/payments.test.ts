import type { Fetch } from '@veweb/chain';
import { createDb, createPool, gbs, orders, paymentMethods, payments } from '@veweb/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { checkDuePayments } from './payments';

const url = process.env.TEST_DATABASE_URL;
const WALLET = '0x1111111111111111111111111111111111111111';
const USDC_BASE = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const HASH = `0x${'ab'.repeat(32)}`;

/** A fake Base node that saw `units` of USDC go to the wallet. */
function node(units: bigint | null, blockTime = 1796119200): Fetch {
  return (async (_url: string, init?: RequestInit) => {
    const { method } = JSON.parse(String(init?.body)) as { method: string };
    const topic = `0x${'0'.repeat(24)}${WALLET.slice(2)}`;
    const answers: Record<string, unknown> = {
      eth_getTransactionReceipt:
        units === null
          ? null
          : {
              status: '0x1',
              blockNumber: '0x10',
              logs: [
                { address: USDC_BASE, topics: [TRANSFER, topic, topic], data: `0x${units.toString(16)}` },
              ],
            },
      eth_blockNumber: '0x40',
      eth_getBlockByNumber: { timestamp: `0x${blockTime.toString(16)}` },
    };
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: answers[method] ?? null }));
  }) as Fetch;
}

describe.skipIf(!url)('payment checks', () => {
  const pool = createPool(url ?? '', 2);
  const db = createDb(pool);
  const now = new Date('2026-12-01T10:00:00Z');
  const rpc = { base: 'http://base', ethereum: 'http://eth', solana: 'http://sol' };

  beforeEach(async () => {
    await pool.query('truncate payments, orders, payment_methods, gbs restart identity cascade');
  });

  afterAll(async () => {
    await pool.end();
  });

  async function pendingPayment(expectedCents = 4500) {
    const [gb] = await db.insert(gbs).values({ slug: 'gb', name: 'GB' }).returning();
    const [method] = await db
      .insert(paymentMethods)
      .values({ gbId: gb!.id, kind: 'crypto', chain: 'base', token: 'USDC', address: WALLET })
      .returning();
    const [order] = await db
      .insert(orders)
      .values({
        gbId: gb!.id,
        currency: 'USD',
        itemsCents: expectedCents,
        totalCents: expectedCents,
        status: 'payment_review',
        createdAt: new Date(now.getTime() - 3600_000),
      })
      .returning();
    const [payment] = await db
      .insert(payments)
      .values({
        orderId: order!.id,
        methodId: method!.id,
        kind: 'crypto',
        chain: 'base',
        txHash: HASH,
        expectedCents,
        createdAt: now,
        nextCheckAt: now,
      })
      .returning();
    return payment!;
  }

  const result = async (id: string) => (await db.select().from(payments).where(eq(payments.id, id)))[0];

  it('marks an exact payment ok and remembers what arrived', async () => {
    const p = await pendingPayment();
    await checkDuePayments({ db, rpc, now: () => now, fetchImpl: node(45_000_000n) });
    expect(await result(p.id)).toMatchObject({ check: 'ok', receivedUnits: '45000000' });
  });

  it('tells short and over payments apart', async () => {
    const p = await pendingPayment();
    await checkDuePayments({ db, rpc, now: () => now, fetchImpl: node(44_000_000n) });
    expect((await result(p.id))?.check).toBe('short');
    await pool.query('update payments set "check" = \'pending\'');
    await checkDuePayments({ db, rpc, now: () => now, fetchImpl: node(46_000_000n) });
    expect((await result(p.id))?.check).toBe('over');
  });

  it('waits for an unseen transaction and gives up after a day', async () => {
    const p = await pendingPayment();
    await checkDuePayments({ db, rpc, now: () => now, fetchImpl: node(null) });
    const waiting = await result(p.id);
    expect(waiting).toMatchObject({ check: 'pending', checkAttempts: 1 });
    expect(waiting?.nextCheckAt.getTime()).toBeGreaterThan(now.getTime());
    const later = new Date(now.getTime() + 25 * 3600 * 1000);
    await checkDuePayments({ db, rpc, now: () => later, fetchImpl: node(null) });
    expect((await result(p.id))?.check).toBe('failed');
  });

  it('refuses a hash the bot already used', async () => {
    const p = await pendingPayment();
    await checkDuePayments({
      db,
      rpc,
      now: () => now,
      fetchImpl: node(45_000_000n),
      usedByBot: async (_chain, hash) => hash === HASH,
    });
    expect((await result(p.id))?.check).toBe('used');
  });

  it('flags a transfer made before the order existed', async () => {
    const p = await pendingPayment();
    const twoDaysBefore = Math.floor(now.getTime() / 1000) - 2 * 86_400;
    await checkDuePayments({ db, rpc, now: () => now, fetchImpl: node(45_000_000n, twoDaysBefore) });
    expect((await result(p.id))?.check).toBe('old');
  });
});
