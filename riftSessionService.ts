import { randomBytes, createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { pool } from './shared/db.js';
import { constantTimeHexCompare, sha256Hex } from './shared/security.js';
import { settlePlayerReward } from './eventSettlementService.js';

const RIFT_X = 760;
const RIFT_Y = 360;
const RIFT_INTERACTION_RADIUS = 105;
const MIN_SESSION_MS = 8_000;
const MAX_SESSION_MS = 5 * 60_000;
// Prototype tuning value, not a final economy balance.
const BASE_REWARD = 25;

export interface WorldPosition { x: number; y: number }
export interface RiftStartResult { sessionId: string; sessionToken: string; eventCode: string }
export interface RiftClaimResult { reward: number; currency: 'fusion_shards'; replayHash: string; claimKey: string; alreadyClaimed: boolean }

function nearRift(position: WorldPosition): boolean {
  return Math.hypot(position.x - RIFT_X, position.y - RIFT_Y) <= RIFT_INTERACTION_RADIUS;
}

export async function startRiftSession(accountId: string, serverId: string, position: WorldPosition): Promise<RiftStartResult> {
  if (!nearRift(position)) throw new Error('too_far_from_rift');
  await pool.query(
    `UPDATE rift_sessions SET status = 'expired'
     WHERE account_id = $1 AND status = 'active' AND started_at < NOW() - INTERVAL '5 minutes'`,
    [accountId]
  );

  const cooldown = await pool.query(
    `SELECT 1 FROM rift_sessions
     WHERE account_id = $1 AND event_code = 'quantum_forecast'
       AND status = 'claimed' AND completed_at > NOW() - INTERVAL '90 seconds'
     LIMIT 1`,
    [accountId]
  );
  if (cooldown.rowCount) throw new Error('rift_cooldown');

  const active = await pool.query(
    `SELECT 1 FROM rift_sessions WHERE account_id = $1 AND status = 'active' AND started_at > NOW() - INTERVAL '5 minutes' LIMIT 1`,
    [accountId]
  );
  if (active.rowCount) throw new Error('rift_already_active');

  const sessionToken = randomBytes(32).toString('base64url');
  const sessionTokenHash = sha256Hex(sessionToken);
  try {
    const result = await pool.query(
      `INSERT INTO rift_sessions(account_id, server_id, event_code, session_token_hash, start_x, start_y)
       VALUES ($1, $2, 'quantum_forecast', $3, $4, $5)
       RETURNING session_id`,
      [accountId, serverId, sessionTokenHash, position.x, position.y]
    );
    return { sessionId: result.rows[0].session_id as string, sessionToken, eventCode: 'quantum_forecast' };
  } catch (error) {
    if ((error as { code?: string }).code === '23505') throw new Error('rift_already_active');
    throw error;
  }
}

export async function completeRiftSession(
  accountId: string,
  serverId: string,
  sessionId: string,
  sessionToken: string,
  position: WorldPosition
): Promise<RiftClaimResult> {
  if (!nearRift(position)) throw new Error('too_far_from_rift');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query(
      `SELECT * FROM rift_sessions WHERE session_id = $1 AND account_id = $2 FOR UPDATE`,
      [sessionId, accountId]
    );
    if (!found.rowCount) throw new Error('rift_session_not_found');
    const session = found.rows[0] as {
      session_id: string; server_id: string; session_token_hash: string; status: string;
      started_at: Date; completed_at: Date | null; replay_hash: string | null; claim_key: string | null;
      reward_amount: string | null; reward_currency: string | null; event_code: string;
    };

    if (session.server_id !== serverId) throw new Error('wrong_world_server');
    if (!constantTimeHexCompare(session.session_token_hash, sha256Hex(sessionToken))) throw new Error('invalid_session_token');
    if (session.status === 'claimed' && session.claim_key && session.replay_hash) {
      await client.query('COMMIT');
      return {
        reward: Number(session.reward_amount ?? 0),
        currency: 'fusion_shards',
        replayHash: session.replay_hash,
        claimKey: session.claim_key,
        alreadyClaimed: true
      };
    }
    if (session.status !== 'active') throw new Error('rift_session_not_active');

    const elapsed = Date.now() - new Date(session.started_at).getTime();
    if (elapsed < MIN_SESSION_MS) throw new Error('rift_session_too_short');
    if (elapsed > MAX_SESSION_MS) throw new Error('rift_session_expired');

    const claimKey = `rift:${session.session_id}`;
    const completedAt = new Date();
    // This digest is generated only from authoritative server/database values, never from a client-supplied reward or score.
    const replayHash = createHash('sha256')
      .update([session.session_id, accountId, serverId, new Date(session.started_at).toISOString(), completedAt.toISOString(), position.x.toFixed(2), position.y.toFixed(2)].join('|'))
      .digest('hex');

    const snapshot = await client.query(
      `SELECT smoothed_sink_factor FROM economy_snapshots WHERE currency = 'fusion_shards' ORDER BY captured_at DESC LIMIT 1`
    );
    const factor = snapshot.rowCount ? Number(snapshot.rows[0].smoothed_sink_factor) : 1.0;
    const reward = Math.max(1, Math.round(BASE_REWARD * Math.min(1.10, Math.max(0.90, factor))));

    const settled = await settlePlayerReward(client as PoolClient, {
      accountId,
      currency: 'fusion_shards',
      amount: reward,
      reason: 'rift_quantum_forecast',
      referenceId: session.session_id,
      idempotencyKey: claimKey,
      metadata: { eventCode: session.event_code, serverId, replayHash, factor }
    });

    await client.query(
      `UPDATE rift_sessions
       SET status = 'claimed', completed_at = $2, replay_hash = $3, claim_key = $4,
           reward_currency = 'fusion_shards', reward_amount = $5
       WHERE session_id = $1`,
      [session.session_id, completedAt, replayHash, claimKey, settled.amount]
    );
    await client.query('COMMIT');
    return { reward: settled.amount, currency: 'fusion_shards', replayHash, claimKey, alreadyClaimed: settled.alreadySettled };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
