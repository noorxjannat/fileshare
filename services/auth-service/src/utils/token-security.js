import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { redis } from '../config/redis.js';

const BLACKLIST_PREFIX = 'auth:blacklist:';
const REVOKED_SESSION_PREFIX = 'auth:revoked-session:';
function durationToSeconds(value) {
  const match = /^(\d+)(s|m|h|d)$/.exec(String(value || '15m'));
  if (!match) return 15 * 60;
  const amount = Number(match[1]);
  const multiplier = { s: 1, m: 60, h: 3600, d: 86400 }[match[2]];
  return amount * multiplier;
}

const DEFAULT_ACCESS_TOKEN_TTL_SECONDS = durationToSeconds(process.env.JWT_ACCESS_TTL || '15m');

export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function remainingTokenTtl(token) {
  const decoded = jwt.decode(token);
  if (!decoded || typeof decoded.exp !== 'number') return 60;
  return Math.max(1, decoded.exp - Math.floor(Date.now() / 1000));
}

export async function blacklistToken(token) {
  if (!token) return;
  await redis.set(`${BLACKLIST_PREFIX}${hashToken(token)}`, '1', 'EX', remainingTokenTtl(token));
}

export async function isTokenBlacklisted(token) {
  if (!token) return false;
  return (await redis.exists(`${BLACKLIST_PREFIX}${hashToken(token)}`)) === 1;
}

export async function revokeSession(sessionId, ttlSeconds = DEFAULT_ACCESS_TOKEN_TTL_SECONDS) {
  if (!sessionId) return;
  await redis.set(`${REVOKED_SESSION_PREFIX}${sessionId}`, '1', 'EX', ttlSeconds);
}

export async function isSessionRevoked(sessionId) {
  if (!sessionId) return true;
  return (await redis.exists(`${REVOKED_SESSION_PREFIX}${sessionId}`)) === 1;
}
