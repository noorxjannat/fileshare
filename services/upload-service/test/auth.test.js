import 'dotenv/config';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { connectRedis, disconnectRedis, getSecurityRedisClient } from '../src/config/redis.js';
import { createTestPrincipal } from './helpers/authToken.js';

const TEST_SECRET = 'test-jwt-secret-for-microservices-auth-suite';

describe('Upload service authentication boundary', () => {
  let server;
  let baseUrl;
  let principal;

  before(async () => {
    if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) process.env.JWT_SECRET = TEST_SECRET;
    const mongoUri = process.env.TEST_MONGODB_URI || process.env.MONGO_URI || process.env.MONGODB_URI;
    const redisUrl = process.env.TEST_REDIS_URL || process.env.REDIS_URL;
    await connectDB(mongoUri);
    await connectRedis(redisUrl);
    server = await new Promise((resolve) => {
      const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    principal = createTestPrincipal('upload-auth');
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    await disconnectRedis();
    await disconnectDB();
  });

  it('rejects requests without a bearer token', async () => {
    const response = await fetch(`${baseUrl}/api/imports`);
    assert.equal(response.status, 401);
  });

  it('rejects malformed and expired tokens', async () => {
    const malformed = await fetch(`${baseUrl}/api/imports`, {
      headers: { Authorization: 'Bearer not.a.jwt' },
    });
    assert.equal(malformed.status, 401);

    const expired = jwt.sign(
      { sub: principal.userId, sessionId: principal.sessionId, tokenUse: 'access' },
      process.env.JWT_SECRET,
      { algorithm: 'HS256', expiresIn: -10 }
    );
    const expiredResponse = await fetch(`${baseUrl}/api/imports`, {
      headers: { Authorization: `Bearer ${expired}` },
    });
    assert.equal(expiredResponse.status, 401);
  });

  it('accepts a valid auth-service access-token contract', async () => {
    const response = await fetch(`${baseUrl}/api/imports`, {
      headers: { Authorization: `Bearer ${principal.token}` },
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.success, true);
  });

  it('rejects a token when its session has been revoked by auth-service', async () => {
    const redis = getSecurityRedisClient();
    await redis.set(`auth:revoked-session:${principal.sessionId}`, '1', 'EX', 60);
    const response = await fetch(`${baseUrl}/api/imports`, {
      headers: { Authorization: `Bearer ${principal.token}` },
    });
    assert.equal(response.status, 401);
    await redis.del(`auth:revoked-session:${principal.sessionId}`);
  });

  it('rejects a blacklisted access token', async () => {
    const redis = getSecurityRedisClient();
    const tokenHash = crypto.createHash('sha256').update(principal.token).digest('hex');
    const key = `auth:blacklist:${tokenHash}`;
    await redis.set(key, '1', 'EX', 60);
    const response = await fetch(`${baseUrl}/api/imports`, {
      headers: { Authorization: `Bearer ${principal.token}` },
    });
    assert.equal(response.status, 401);
    await redis.del(key);
  });
});
