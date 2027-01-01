import { pool } from './shared/db.js';
import type { Currency } from './eventSettlementService.js';

const columnByCurrency: Record<Currency, string> = {
  fusion_shards: 'fusion_shards',
  rift_cores: 'rift_cores',
  covenant_ingots: 'covenant_ingots'
};

export interface TreasuryTransferInput {
  fromAllianceId: string;
  toAllianceId: string;
  actorAccountId: string;
  currency: Currency;
  amount: number;
  idempotencyKey: string;
}

/** Future alliance feature. Locks both treasury rows in deterministic UUID order. */
export async function transferAllianceTreasury(input: TreasuryTransferInput): Promise<{ transferred: number; alreadyTransferred: boolean }> {
  if (input.fromAllianceId === input.toAllianceId) throw new Error('same_alliance');
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new Error('invalid_amount');
  const column = columnByCurrency[input.currency];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const prior = await client.query('SELECT amount FROM alliance_transfer_logs WHERE idempotency_key = $1', [input.idempotencyKey]);
    if (prior.rowCount) {
      await client.query('COMMIT');
      return { transferred: Number(prior.rows[0].amount), alreadyTransferred: true };
    }

    const ids = [input.fromAllianceId, input.toAllianceId].sort();
    const locked = await client.query(
      `SELECT alliance_id, ${column} AS balance FROM alliance_treasuries
       WHERE alliance_id = ANY($1::uuid[]) ORDER BY alliance_id ASC FOR UPDATE`,
      [ids]
    );
    if (locked.rowCount !== 2) throw new Error('treasury_not_found');
    const source = locked.rows.find((row: { alliance_id: string; balance: string | number }) => row.alliance_id === input.fromAllianceId);
    const destination = locked.rows.find((row: { alliance_id: string; balance: string | number }) => row.alliance_id === input.toAllianceId);
    if (!source || !destination) throw new Error('treasury_not_found');

    const member = await client.query(
      `SELECT joined_at, is_shell_flagged FROM alliance_members
       WHERE alliance_id = $1 AND account_id = $2 FOR UPDATE`,
      [input.fromAllianceId, input.actorAccountId]
    );
    if (!member.rowCount || member.rows[0].is_shell_flagged) throw new Error('not_authorized');
    if (Date.now() - new Date(member.rows[0].joined_at).getTime() < 72 * 60 * 60 * 1000) throw new Error('alliance_maturity_required');

    const recent = await client.query(
      `SELECT COALESCE(SUM(amount), 0)::bigint AS drained
       FROM alliance_transfer_logs
       WHERE from_alliance_id = $1 AND currency = $2 AND created_at >= NOW() - INTERVAL '24 hours'`,
      [input.fromAllianceId, input.currency]
    );
    const drained = Number(recent.rows[0].drained);
    const balance = Number(source.balance);
    const dailyBaseline = balance + drained;
    if (input.amount > balance) throw new Error('insufficient_treasury');
    if (drained + input.amount > Math.floor(dailyBaseline * 0.25)) throw new Error('daily_drain_cap');

    await client.query(
      `UPDATE alliance_treasuries SET ${column} = ${column} - $2, updated_at = NOW() WHERE alliance_id = $1`,
      [input.fromAllianceId, input.amount]
    );
    await client.query(
      `UPDATE alliance_treasuries SET ${column} = ${column} + $2, updated_at = NOW() WHERE alliance_id = $1`,
      [input.toAllianceId, input.amount]
    );
    await client.query(
      `INSERT INTO alliance_transfer_logs(from_alliance_id, to_alliance_id, currency, amount, actor_account_id, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [input.fromAllianceId, input.toAllianceId, input.currency, input.amount, input.actorAccountId, input.idempotencyKey]
    );
    await client.query('COMMIT');
    return { transferred: input.amount, alreadyTransferred: false };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
