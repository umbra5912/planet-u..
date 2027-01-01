import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { pool } from '../../../src/shared/db.js';
import { cookieValue, hashPassword, signToken, verifyPassword, verifyToken } from '../../../src/shared/security.js';

const PORT = Number(process.env.API_PORT ?? 3001);
const COOKIE_NAME = process.env.COOKIE_NAME ?? 'planet_u_session';
const COOKIE_SECURE = process.env.COOKIE_SECURE === 'true';
const WEB_ORIGIN = process.env.WEB_ORIGIN ?? '';
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

interface AuthUser { accountId: string; username: string }

function json(res: ServerResponse, status: number, payload: unknown, extraHeaders: Record<string, string> = {}): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    ...extraHeaders
  });
  res.end(JSON.stringify(payload));
}

function cookieHeader(token: string, maxAge = 60 * 60 * 12): string {
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}${COOKIE_SECURE ? '; Secure' : ''}`;
}

function clearCookieHeader(): string {
  return `${COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${COOKIE_SECURE ? '; Secure' : ''}`;
}

function rateLimit(req: IncomingMessage, res: ServerResponse, bucket: string, limit: number, windowMs: number): boolean {
  const ip = (req.headers['x-forwarded-for']?.toString().split(',')[0] ?? req.socket.remoteAddress ?? 'unknown').trim();
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const current = rateBuckets.get(key);
  if (!current || current.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  current.count += 1;
  if (current.count > limit) {
    json(res, 429, { error: 'rate_limited', message: 'محاولات كثيرة. حاول بعد قليل.' }, { 'Retry-After': String(Math.ceil((current.resetAt - now) / 1000)) });
    return false;
  }
  return true;
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 20_000) throw new Error('body_too_large');
    chunks.push(buffer);
  }
  if (!chunks.length) return {};
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid_json');
  return parsed as Record<string, unknown>;
}

function authUser(req: IncomingMessage): AuthUser | null {
  const token = cookieValue(req.headers.cookie, COOKIE_NAME);
  if (!token) return null;
  const claims = verifyToken(token, 'session');
  return claims ? { accountId: claims.sub, username: claims.username } : null;
}

function originAllowed(req: IncomingMessage): boolean {
  if (!WEB_ORIGIN) return true;
  const origin = req.headers.origin;
  return !origin || origin === WEB_ORIGIN;
}

function requireAuth(req: IncomingMessage, res: ServerResponse): AuthUser | null {
  const user = authUser(req);
  if (!user) json(res, 401, { error: 'unauthorized', message: 'سجّل الدخول أولاً.' });
  return user;
}

function normalizeError(error: unknown): { status: number; code: string; message: string } {
  const message = error instanceof Error ? error.message : 'internal_error';
  const known: Record<string, [number, string]> = {
    body_too_large: [413, 'الطلب كبير جداً.'],
    invalid_json: [400, 'صيغة الطلب غير صحيحة.'],
    username_invalid: [400, 'اسم المستخدم يجب أن يكون 3 إلى 20 حرفاً إنجليزياً أو رقماً أو _.'],
    password_invalid: [400, 'كلمة المرور يجب أن تكون 8 أحرف على الأقل.'],
    username_taken: [409, 'اسم المستخدم مستخدم بالفعل.'],
    credentials_invalid: [401, 'اسم المستخدم أو كلمة المرور غير صحيح.'],
    item_not_found: [404, 'العنصر غير موجود.'],
    already_owned: [409, 'هذا المظهر موجود في مجموعتك بالفعل.'],
    insufficient_funds: [409, 'رصيد أصداف الاندماج غير كافٍ.'],
    cosmetic_not_owned: [403, 'يجب امتلاك المظهر قبل استخدامه.'],
    rift_already_active: [409, 'لديك جلسة شق نشطة بالفعل.'],
    world_server_unavailable: [503, 'لا يوجد خادم متاح لهذه المنطقة حالياً.']
  };
  const match = known[message];
  if (match) return { status: match[0], code: message, message: match[1] };
  return { status: 500, code: 'internal_error', message: 'حدث خطأ غير متوقع.' };
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const method = req.method ?? 'GET';
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  const path = url.pathname;

  if (method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }
  if (!path.startsWith('/api/')) {
    json(res, 404, { error: 'not_found' });
    return;
  }
  if (!originAllowed(req) && method !== 'GET') {
    json(res, 403, { error: 'origin_denied' });
    return;
  }

  if (method === 'GET' && path === '/api/health') {
    await pool.query('SELECT 1');
    json(res, 200, { ok: true, service: 'planet-u-api', time: new Date().toISOString() });
    return;
  }

  if (method === 'POST' && path === '/api/auth/register') {
    if (!rateLimit(req, res, 'register', 8, 60 * 60 * 1000)) return;
    const body = await readBody(req);
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) throw new Error('username_invalid');
    if (password.length < 8 || password.length > 128) throw new Error('password_invalid');
    const { salt, hash } = await hashPassword(password);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const created = await client.query(
        `INSERT INTO accounts(username, password_salt, password_hash) VALUES ($1, $2, $3) RETURNING account_id`,
        [username, salt, hash]
      );
      const accountId = created.rows[0].account_id as string;
      await client.query(`INSERT INTO player_profiles(account_id, display_name) VALUES ($1, $2)`, [accountId, username]);
      await client.query(`INSERT INTO wallets(account_id, fusion_shards) VALUES ($1, 50)`, [accountId]);
      await client.query(
        `INSERT INTO owned_cosmetics(account_id, item_id) VALUES ($1, 'aurora-default')`,
        [accountId]
      );
      await client.query(
        `INSERT INTO economy_ledger(account_id, currency, delta_amount, flow_type, reason, reference_id, idempotency_key, metadata)
         VALUES ($1, 'fusion_shards', 50, 'grant', 'new_player_grant', $1::text, $2, '{"source":"server_registration"}'::jsonb)`,
        [accountId, `starter-grant:${accountId}`]
      );
      await client.query('COMMIT');
      const token = signToken(accountId, username, 'session');
      json(res, 201, { ok: true, user: { accountId, username } }, { 'Set-Cookie': cookieHeader(token) });
    } catch (error) {
      await client.query('ROLLBACK');
      if ((error as { code?: string }).code === '23505') throw new Error('username_taken');
      throw error;
    } finally {
      client.release();
    }
    return;
  }

  if (method === 'POST' && path === '/api/auth/login') {
    if (!rateLimit(req, res, 'login', 20, 15 * 60 * 1000)) return;
    const body = await readBody(req);
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const found = await pool.query(
      `SELECT account_id, username, password_salt, password_hash, is_disabled FROM accounts WHERE username = $1 LIMIT 1`,
      [username]
    );
    if (!found.rowCount || found.rows[0].is_disabled || !(await verifyPassword(password, found.rows[0].password_salt, found.rows[0].password_hash))) {
      throw new Error('credentials_invalid');
    }
    const accountId = found.rows[0].account_id as string;
    const token = signToken(accountId, found.rows[0].username as string, 'session');
    json(res, 200, { ok: true, user: { accountId, username: found.rows[0].username } }, { 'Set-Cookie': cookieHeader(token) });
    return;
  }

  if (method === 'POST' && path === '/api/auth/logout') {
    json(res, 200, { ok: true }, { 'Set-Cookie': clearCookieHeader() });
    return;
  }

  if (method === 'GET' && path === '/api/me') {
    const user = requireAuth(req, res);
    if (!user) return;
    const result = await pool.query(
      `SELECT a.account_id, a.username, p.display_name, p.avatar_cosmetic_id,
              w.fusion_shards, w.rift_cores, w.covenant_ingots,
              ps.x, ps.y, ps.region_id
       FROM accounts a
       JOIN player_profiles p ON p.account_id = a.account_id
       JOIN wallets w ON w.account_id = a.account_id
       LEFT JOIN player_states ps ON ps.account_id = a.account_id
       WHERE a.account_id = $1`,
      [user.accountId]
    );
    if (!result.rowCount) { json(res, 404, { error: 'account_not_found' }); return; }
    json(res, 200, { user: result.rows[0] });
    return;
  }

  if (method === 'POST' && path === '/api/auth/ws-ticket') {
    const user = requireAuth(req, res);
    if (!user) return;
    const body = await readBody(req);
    const serverId = typeof body.serverId === 'string' ? body.serverId : '';
    const server = await pool.query(
      `SELECT server_id FROM world_instances WHERE server_id = $1 AND status = 'online'
        AND last_heartbeat_at > NOW() - INTERVAL '30 seconds' LIMIT 1`,
      [serverId]
    );
    if (!server.rowCount) throw new Error('world_server_unavailable');
    const account = await pool.query('SELECT username FROM accounts WHERE account_id = $1 AND is_disabled = FALSE', [user.accountId]);
    if (!account.rowCount) throw new Error('credentials_invalid');
    const ticket = signToken(user.accountId, account.rows[0].username as string, 'world-ticket', 60, serverId);
    json(res, 200, { ticket });
    return;
  }

  if (method === 'GET' && path === '/api/world/content') {
    const serverId = url.searchParams.get('serverId') ?? '';
    if (!serverId) { json(res, 400, { error: 'server_id_required' }); return; }
    const result = await pool.query(
      `SELECT p.pack_id AS id, p.display_name AS name, p.description,
              COALESCE(json_agg(json_build_object(
                'id', a.asset_id, 'kind', a.asset_kind, 'name', a.display_name,
                'description', a.description, 'spec', a.production_spec, 'version', a.asset_version
              ) ORDER BY a.asset_id) FILTER (WHERE a.asset_id IS NOT NULL), '[]'::json) AS assets
       FROM world_server_content_unlocks u
       JOIN world_content_packs p ON p.pack_id = u.pack_id AND p.enabled = TRUE
       LEFT JOIN world_content_assets a ON a.pack_id = p.pack_id AND a.enabled = TRUE
       JOIN world_instances w ON w.server_id = u.server_id
       WHERE u.server_id = $1 AND w.status = 'online'
         AND w.last_heartbeat_at > NOW() - INTERVAL '30 seconds'
       GROUP BY p.pack_id, p.display_name, p.description
       ORDER BY p.pack_id`,
      [serverId]
    );
    json(res, 200, { serverId, packs: result.rows });
    return;
  }

  if (method === 'GET' && path === '/api/world/servers') {
    const regionId = url.searchParams.get('region') ?? 'starter-1x1';
    const servers = await pool.query(
      `SELECT server_id AS id, region_id AS "regionId", display_name AS name,
              public_ws_url AS "wsUrl", current_players AS "currentPlayers", max_players AS "maxPlayers"
       FROM world_instances
       WHERE region_id = $1 AND status = 'online'
         AND last_heartbeat_at > NOW() - INTERVAL '30 seconds'
         AND current_players < max_players
       ORDER BY (current_players::numeric / max_players::numeric) ASC, last_heartbeat_at DESC`,
      [regionId]
    );
    json(res, 200, { servers: servers.rows });
    return;
  }

  if (method === 'GET' && path === '/api/economy/snapshot') {
    const snapshots = await pool.query(
      `SELECT currency, active_players AS "activePlayers", sink_ratio AS "sinkRatio",
              smoothed_sink_factor AS "smoothedSinkFactor", captured_at AS "capturedAt"
       FROM economy_snapshots ORDER BY captured_at DESC LIMIT 3`
    );
    json(res, 200, { snapshots: snapshots.rows });
    return;
  }

  if (method === 'GET' && path === '/api/store/catalog') {
    const user = requireAuth(req, res);
    if (!user) return;
    const items = await pool.query(
      `SELECT c.item_id AS id, c.display_name AS name, c.description, c.price_fusion_shards AS price,
              c.tint, (o.account_id IS NOT NULL) AS owned
       FROM cosmetic_items c LEFT JOIN owned_cosmetics o
         ON o.item_id = c.item_id AND o.account_id = $1
       WHERE c.enabled = TRUE ORDER BY c.sort_order, c.item_id`,
      [user.accountId]
    );
    json(res, 200, { items: items.rows });
    return;
  }

  if (method === 'POST' && path === '/api/store/purchase') {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!rateLimit(req, res, 'purchase', 20, 60_000)) return;
    const body = await readBody(req);
    const itemId = typeof body.itemId === 'string' ? body.itemId : '';
    const idempotencyKey = typeof body.idempotencyKey === 'string' && /^[A-Za-z0-9:_-]{8,100}$/.test(body.idempotencyKey)
      ? body.idempotencyKey : randomUUID();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const prior = await client.query('SELECT delta_amount FROM economy_ledger WHERE idempotency_key = $1', [idempotencyKey]);
      if (prior.rowCount) {
        await client.query('COMMIT');
        json(res, 200, { ok: true, alreadyPurchased: true });
        return;
      }
      const item = await client.query(
        `SELECT item_id, price_fusion_shards FROM cosmetic_items WHERE item_id = $1 AND enabled = TRUE FOR UPDATE`,
        [itemId]
      );
      if (!item.rowCount) throw new Error('item_not_found');
      const alreadyOwned = await client.query('SELECT 1 FROM owned_cosmetics WHERE account_id = $1 AND item_id = $2', [user.accountId, itemId]);
      if (alreadyOwned.rowCount) throw new Error('already_owned');
      const price = Number(item.rows[0].price_fusion_shards);
      const wallet = await client.query('SELECT fusion_shards FROM wallets WHERE account_id = $1 FOR UPDATE', [user.accountId]);
      if (!wallet.rowCount || Number(wallet.rows[0].fusion_shards) < price) throw new Error('insufficient_funds');
      await client.query('UPDATE wallets SET fusion_shards = fusion_shards - $2, updated_at = NOW() WHERE account_id = $1', [user.accountId, price]);
      await client.query('INSERT INTO owned_cosmetics(account_id, item_id) VALUES ($1, $2)', [user.accountId, itemId]);
      await client.query(
        `INSERT INTO economy_ledger(account_id, currency, delta_amount, flow_type, reason, reference_id, idempotency_key, metadata)
         VALUES ($1, 'fusion_shards', $2, 'sink', 'cosmetic_purchase', $3, $4, $5::jsonb)`,
        [user.accountId, -price, itemId, idempotencyKey, JSON.stringify({ itemId })]
      );
      await client.query('COMMIT');
      json(res, 200, { ok: true, itemId, spent: price });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    return;
  }

  if (method === 'POST' && path === '/api/store/equip') {
    const user = requireAuth(req, res);
    if (!user) return;
    const body = await readBody(req);
    const itemId = typeof body.itemId === 'string' ? body.itemId : '';
    const ownership = await pool.query('SELECT 1 FROM owned_cosmetics WHERE account_id = $1 AND item_id = $2', [user.accountId, itemId]);
    if (!ownership.rowCount) throw new Error('cosmetic_not_owned');
    await pool.query('UPDATE player_profiles SET avatar_cosmetic_id = $2, updated_at = NOW() WHERE account_id = $1', [user.accountId, itemId]);
    json(res, 200, { ok: true, equipped: itemId });
    return;
  }

  json(res, 404, { error: 'not_found' });
}

const server = createServer(async (req, res) => {
  try {
    await handle(req, res);
  } catch (error) {
    const normalized = normalizeError(error);
    if (normalized.status === 500) console.error('[api]', error);
    if (!res.headersSent) json(res, normalized.status, { error: normalized.code, message: normalized.message });
    else res.destroy();
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[api] listening on ${PORT}`);
});

const snapshotTimer = setInterval(() => {
  void pool.query('SELECT capture_economy_snapshot()').catch((error) => console.error('[economy-snapshot]', error));
}, 15 * 60 * 1000);
snapshotTimer.unref();
void pool.query('SELECT capture_economy_snapshot()').catch((error) => console.error('[economy-snapshot:first]', error));

const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, value] of rateBuckets.entries()) if (value.resetAt <= now) rateBuckets.delete(key);
}, 10 * 60 * 1000);
cleanupTimer.unref();

async function shutdown(): Promise<void> {
  clearInterval(snapshotTimer);
  clearInterval(cleanupTimer);
  server.close();
  await pool.end();
}
process.on('SIGTERM', () => { void shutdown(); });
process.on('SIGINT', () => { void shutdown(); });
