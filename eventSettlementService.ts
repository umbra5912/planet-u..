import type { PoolClient } from 'pg';

export type Currency = 'fusion_shards' | 'rift_cores' | 'covenant_ingots';

const walletColumn: Record<Currency, string> = {
  fusion_shards: 'fusion_shards',
  rift_cores: 'rift_cores',
  covenant_ingots: 'covenant_ingots'
};

export interface RewardSettlementInput {
  accountId: string;
  currency: Currency;
  amount: number;
  reason: string;
  referenceId: string;
  idempotencyKey: string;
  metadata: Record<string, unknown>;
}

/** Must be called inside the caller's transaction. The amount is computed by the server. */
export async function settlePlayerReward(client: PoolClient, input: RewardSettlementInput): Promise<{ amount: number; alreadySettled: boolean }> {
  const column = walletColumn[input.currency];
  const existing = await client.query(
    `SELECT delta_amount FROM economy_ledger WHERE idempotency_key = $1 LIMIT 1`,
    [input.idempotencyKey]
  );
  if (existing.rowCount) {
    return { amount: Number(existing.rows[0].delta_amount), alreadySettled: true };
  }

  await client.query(`SELECT account_id FROM wallets WHERE account_id = $1 FOR UPDATE`, [input.accountId]);
  const update = await client.query(
    `UPDATE wallets SET ${column} = ${column} + $2, updated_at = NOW() WHERE account_id = $1 RETURNING ${column}`,
    [input.accountId, input.amount]
  );
  if (!update.rowCount) throw new Error('wallet_not_found');

  await client.query(
    `INSERT INTO economy_ledger
      (account_id, currency, delta_amount, flow_type, reason, reference_id, idempotency_key, metadata)
     VALUES ($1, $2, $3, 'reward', $4, $5, $6, $7::jsonb)`,
    [input.accountId, input.currency, input.amount, input.reason, input.referenceId, input.idempotencyKey, JSON.stringify(input.metadata)]
  );
  return { amount: input.amount, alreadySettled: false };
}
