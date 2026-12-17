import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { getSecurityRedisClient } from '../config/redis.js';

export function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32 || secret.startsWith('replace-this-')) {
    throw new Error('JWT_SECRET is required and must contain at least 32 characters.');
  }
  return secret;
}

function tokenHash(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export async function authenticate(req, res, next) {
  const authHeader = req.get('Authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  const token = match?.[1]?.trim();
  if (!token) return res.status(401).json({ error: 'Authentication required.' });

  try {
    const payload = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] });
    if (
      payload.tokenUse !== 'access' ||
      typeof payload.sub !== 'string' ||
      !payload.sub ||
      typeof payload.sessionId !== 'string' ||
      !payload.sessionId
    ) {
      return res.status(401).json({ error: 'Invalid authentication token.' });
    }

    const redis = getSecurityRedisClient();
    const [blacklisted, revokedSession] = await Promise.all([
      redis.exists(`auth:blacklist:${tokenHash(token)}`),
      redis.exists(`auth:revoked-session:${payload.sessionId}`),
    ]);
    if (blacklisted || revokedSession) {
      return res.status(401).json({ error: 'Authentication token has been revoked.' });
    }

    req.userId = payload.sub;
    req.sessionId = payload.sessionId;
    req.authToken = token;
    return next();
  } catch (err) {
    if (['TokenExpiredError', 'JsonWebTokenError', 'NotBeforeError'].includes(err.name)) {
      const message = err.name === 'TokenExpiredError'
        ? 'Authentication token has expired.'
        : 'Invalid authentication token.';
      return res.status(401).json({ error: message });
    }
    console.error('[Upload] Authentication dependency failed:', err.message);
    return res.status(503).json({ error: 'Authentication service is temporarily unavailable.' });
  }
}
