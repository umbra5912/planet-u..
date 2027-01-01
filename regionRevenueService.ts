import { pool } from './shared/db.js';
import type { Currency } from './eventSettlementService.js';

export interface RegionRevenueInput {
  regionId: string;
  currency: Currency;
  grossAmount: number;
  allianceId: string;
  participantIds: string[];
  idempotencyKey: string;
}

/** Calls the database's immutable 40/35/15/10 revenue distribution function. */
export async function distributeRegionRevenue(input: RegionRevenueInput): Promise<Record<string, unknown>> {
  if (!Number.isSafeInteger(input.grossAmount) || input.grossAmount < 20) throw new Error('invalid_gross_amount');
  if (!input.idempotencyKey || input.idempotencyKey.length < 8) throw new Error('idempotency_key_required');
  const result = await pool.query(
    `SELECT distribute_region_revenue($1, $2, $3, $4, $5::uuid[], $6) AS distribution`,
    [input.regionId, input.currency, input.grossAmount, input.allianceId, input.participantIds, input.idempotencyKey]
  );
  return result.rows[0].distribution as Record<string, unknown>;
}
