import jwt from 'jsonwebtoken';
import config from '../config/config.js';
import User from '../models/user.model.js';
import Session from '../models/session.model.js';
import { redis } from '../config/redis.js';
import { isTokenBlacklisted } from '../utils/token-security.js';

function unauthorized(res, message = 'Invalid or expired token') {
  return res.status(401).json({ message });
}

export const authenticate = async (req, res, next) => {
  try {
    const match = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '');
    const token = match?.[1]?.trim();
    if (!token) return unauthorized(res, 'Bearer access token required');

    const decoded = jwt.verify(token, config.JWT_SECRET, { algorithms: ['HS256'] });
    if (
      decoded.tokenUse !== 'access' ||
      typeof decoded.sub !== 'string' ||
      !decoded.sub ||
      typeof decoded.sessionId !== 'string' ||
      !decoded.sessionId
    ) {
      return unauthorized(res, 'Invalid token');
    }

    let blacklisted;
    try {
      blacklisted = await isTokenBlacklisted(token);
    } catch (error) {
      console.error('[Auth] Token blacklist lookup failed:', error.message);
      return res.status(503).json({ message: 'Token security service unavailable' });
    }
    if (blacklisted) return unauthorized(res, 'Access token has been revoked');

    const session = await Session.findOne({
      _id: decoded.sessionId,
      user: decoded.sub,
      revoked: false,
    }).lean();
    if (!session) return unauthorized(res, 'Session expired or revoked');

    const useProfileCache = req.method === 'GET' && req.baseUrl === '/api/auth' && req.path === '/get-me';
    const cacheKey = `user:${decoded.sub}`;
    let user = null;
    let cacheStatus = 'miss';

    if (useProfileCache) {
      try {
        const cached = await redis.get(cacheKey);
        if (cached) {
          user = JSON.parse(cached);
          cacheStatus = 'hit';
        }
      } catch (error) {
        console.warn('[Auth] Profile cache read failed:', error.message);
      }
    }

    if (!user) {
      const record = await User.findById(decoded.sub).select('name email role createdAt').lean();
      if (!record) return unauthorized(res, 'User not found');
      user = {
        id: record._id.toString(),
        name: record.name,
        email: record.email,
        role: record.role,
        createdAt: record.createdAt,
      };
      if (useProfileCache) {
        await redis.set(cacheKey, JSON.stringify(user), 'EX', 300).catch((error) => {
          console.warn('[Auth] Profile cache write failed:', error.message);
        });
      }
    }

    req.user = user;
    req.session = session;
    req.accessToken = token;
    req.cacheStatus = cacheStatus;
    return next();
  } catch (error) {
    if (['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError', 'CastError'].includes(error.name)) {
      return unauthorized(res);
    }
    console.error('[Auth] Authentication failed:', error);
    return res.status(500).json({ message: 'Authentication failed' });
  }
};
