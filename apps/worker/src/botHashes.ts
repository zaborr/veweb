import type { Chain } from '@veweb/chain';
import pg from 'pg';

/**
 * While the bot still runs, a transaction it already counted must not pay an
 * order here. This reads the bot's database (with a read-only user) for the
 * hash, in any letter case for EVM chains (the bot stored them as typed).
 */
export function botHashChecker(url: string) {
  const pool = new pg.Pool({ connectionString: url, max: 2 });
  pool.on('error', (error) => console.warn('Bot database connection closed:', error.message));
  return {
    async usedByBot(chain: Chain, hash: string): Promise<boolean> {
      const evm = chain !== 'solana';
      const { rows } = await pool.query<{ n: number }>(
        evm
          ? `select count(*)::int as n from orders
             where lower(payment_tx_hash) = lower($1)
                or exists (select 1 from jsonb_array_elements(coalesce(payment_log, '[]'::jsonb)) e where lower(e->>'txHash') = lower($1))`
          : `select count(*)::int as n from orders
             where payment_tx_hash = $1
                or payment_log @> jsonb_build_array(jsonb_build_object('txHash', $1::text))`,
        [hash],
      );
      return (rows[0]?.n ?? 0) > 0;
    },
    end: () => pool.end(),
  };
}
