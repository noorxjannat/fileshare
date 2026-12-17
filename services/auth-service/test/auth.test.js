import 'dotenv/config';
import crypto from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import { connectDB, disconnectDB } from '../src/config/database.js';
import { checkRedis, redis } from '../src/config/redis.js';
import User from '../src/models/user.model.js';
import Session from '../src/models/session.model.js';

const TEST_RUN_ID = `auth-${Date.now()}`;
const TEST_PASSWORD = 'StrongPassword123';

describe('Auth service and canonical User model', () => {
  let server;
  let baseUrl;
  let userId;
  let accessToken;

  before(async () => {
    const mongoUri = process.env.TEST_MONGODB_URI || process.env.MONGO_URI || process.env.MONGODB_URI;
    await connectDB(mongoUri);
    await checkRedis();
    await Promise.all([User.init(), Session.init()]);
    server = await new Promise((resolve) => {
      const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (userId) {
      await Session.deleteMany({ user: userId });
      await User.deleteOne({ _id: userId });
    }
    await User.deleteMany({ email: { $regex: `^${TEST_RUN_ID}` } });
    if (server) await new Promise((resolve) => server.close(resolve));
    await redis.quit().catch(() => redis.disconnect());
    await disconnectDB();
  });

  it('registers a user using the CSV service schema and stores a bcrypt password', async () => {
    const response = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: '  Integration User  ',
        email: `${TEST_RUN_ID}@example.com`,
        password: TEST_PASSWORD,
        role: 'admin',
      }),
    });
    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.user.name, 'Integration User');
    assert.equal(body.user.email, `${TEST_RUN_ID}@example.com`);
    assert.equal(body.user.role, 'user');
    assert.ok(body.accessToken);
    assert.equal('password' in body.user, false);
    userId = body.user.id;
    accessToken = body.accessToken;

    const stored = await User.findById(userId).select('+password');
    assert.match(stored.password, /^\$2[aby]\$/);
    assert.equal(stored.name, 'Integration User');
    assert.equal(stored.role, 'user');

    const defaultQuery = await User.findById(userId);
    assert.equal(defaultQuery.password, undefined);
    const indexes = await User.collection.indexes();
    assert.ok(indexes.some((index) => index.key?.email === 1 && index.unique === true));
  });

  it('logs in and returns a JWT using the shared sub/sessionId/tokenUse contract', async () => {
    const response = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: `${TEST_RUN_ID}@example.com`, password: TEST_PASSWORD }),
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.ok(body.accessToken);
    assert.equal(body.user.id, userId);
    accessToken = body.accessToken;

    const payload = JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString('utf8'));
    assert.equal(payload.sub, userId);
    assert.ok(payload.sessionId);
    assert.equal(payload.tokenUse, 'access');
  });

  it('returns the authenticated user profile without the password', async () => {
    const response = await fetch(`${baseUrl}/api/auth/get-me`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.user.id, userId);
    assert.equal(body.user.name, 'Integration User');
    assert.equal(body.user.email, `${TEST_RUN_ID}@example.com`);
    assert.equal('password' in body.user, false);
  });

  it('upgrades an existing SHA-256 password hash to bcrypt after a successful login', async () => {
    const email = `${TEST_RUN_ID}-legacy@example.com`;
    const legacyPassword = 'LegacyPassword123';
    const legacyHash = crypto.createHash('sha256').update(legacyPassword).digest('hex');
    const legacy = await User.collection.insertOne({
      username: 'Legacy Username',
      email,
      password: legacyHash,
      role: 'user',
      createdAt: new Date(),
    });

    const response = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: legacyPassword }),
    });
    assert.equal(response.status, 200);

    const upgraded = await User.findById(legacy.insertedId).select('+password +username');
    assert.equal(upgraded.name, 'Legacy Username');
    assert.match(upgraded.password, /^\$2[aby]\$/);
    await Session.deleteMany({ user: legacy.insertedId });
    await User.deleteOne({ _id: legacy.insertedId });
  });

  it('rejects missing or invalid credentials', async () => {
    const response = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: `${TEST_RUN_ID}@example.com`, password: 'wrong-password' }),
    });
    assert.equal(response.status, 401);
  });
});
