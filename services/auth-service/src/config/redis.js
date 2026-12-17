import Redis from 'ioredis';
import config from './config.js';

export const redis = new Redis(config.REDIS_URL, {
  lazyConnect: false,
  maxRetriesPerRequest: 1,
  enableOfflineQueue: false,
  retryStrategy(times) {
    return Math.min(times * 500, 5000);
  },
});

redis.on('ready', () => console.log('[Auth] Redis ready'));
redis.on('reconnecting', () => console.warn('[Auth] Redis reconnecting'));
redis.on('error', (error) => console.error('[Auth] Redis error:', error.message));

export async function checkRedis() {
  return (await redis.ping()) === 'PONG';
}
