import {
  createHmac,
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
  createHash
} from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
const secret = process.env.JWT_SECRET ?? '';
if (secret.length < 32) {
  throw new Error('JWT_SECRET must contain at least 32 characters. Generate one with: openssl rand -base64 48');
}

export type TokenPurpose = 'session' | 'world-ticket';
export interface TokenClaims {
  sub: string;
  username: string;
  purpose: TokenPurpose;
  iat: number;
  exp: number;
  serverId?: string;
}

const base64url = (value: string | Buffer): string => Buffer.from(value).toString('base64url');
const signature = (input: string): string => createHmac('sha256', secret).update(input).digest('base64url');

export async function hashPassword(password: string): Promise<{ salt: string; hash: string }> {
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, 64) as Buffer;
  return { salt: salt.toString('hex'), hash: derived.toString('hex') };
}

export async function verifyPassword(password: string, saltHex: string, hashHex: string): Promise<boolean> {
  try {
    const expected = Buffer.from(hashHex, 'hex');
    const actual = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length) as Buffer;
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export function signToken(
  subject: string,
  username: string,
  purpose: TokenPurpose = 'session',
  lifetimeSeconds = purpose === 'session' ? 60 * 60 * 12 : 60,
  serverId?: string
): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64url(JSON.stringify({ sub: subject, username, purpose, iat: now, exp: now + lifetimeSeconds, ...(serverId ? { serverId } : {}) }));
  const input = `${header}.${payload}`;
  return `${input}.${signature(input)}`;
}

export function verifyToken(token: string, expectedPurpose: TokenPurpose = 'session'): TokenClaims | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, payload, suppliedSignature] = parts as [string, string, string];
    const input = `${header}.${payload}`;
    const expected = Buffer.from(signature(input));
    const actual = Buffer.from(suppliedSignature);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as TokenClaims;
    if (!claims.sub || !claims.username || claims.purpose !== expectedPurpose || claims.exp <= Math.floor(Date.now() / 1000)) return null;
    return claims;
  } catch {
    return null;
  }
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function constantTimeHexCompare(leftHex: string, rightHex: string): boolean {
  const left = Buffer.from(leftHex, 'hex');
  const right = Buffer.from(rightHex, 'hex');
  return left.length > 0 && left.length === right.length && timingSafeEqual(left, right);
}

export function cookieValue(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return null;
}
