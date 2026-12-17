import express from 'express';
import mongoose from 'mongoose';
import { connectDB, getMongoStatus, getMongoUri } from './config/db.js';
import { getRedisStatus, getSecurityRedisClient } from './config/redis.js';
import importRoutes from './routes/import.routes.js';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

async function ensureDatabase(_req, _res, next) {
  try {
    await connectDB();
    return next();
  } catch (err) {
    err.statusCode = 503;
    return next(err);
  }
}

app.get('/health', async (_req, res) => {
  if (getMongoUri() && getMongoStatus() === 'disconnected') {
    await connectDB().catch(() => {});
  }

  let redisStatus = 'down';
  try {
    await getSecurityRedisClient().ping();
    redisStatus = 'up';
  } catch {
    // The health response intentionally avoids leaking dependency details.
  }

  const mongoStatus = mongoose.connection.readyState === 1 ? 'up' : 'down';
  const healthy = mongoStatus === 'up' && redisStatus === 'up';
  return res.status(healthy ? 200 : 503).json({
    service: 'upload-service',
    status: healthy ? 'ok' : 'degraded',
    services: { mongodb: mongoStatus, redis: redisStatus, queueRedis: getRedisStatus() },
  });
});

app.use('/api', ensureDatabase);
app.use('/api/imports', importRoutes);

app.use((_req, res) => res.status(404).json({ error: 'Route not found.' }));

app.use((err, _req, res, _next) => {
  if (res.headersSent) return;
  if (err.type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400)) {
    return res.status(400).json({ error: 'Invalid JSON request body.' });
  }
  if (err.type === 'entity.too.large' || err.status === 413) {
    return res.status(413).json({ error: 'Request payload is too large.' });
  }
  const status = err.statusCode || err.status || 500;
  const message = status >= 500 && process.env.NODE_ENV === 'production'
    ? 'Internal server error.'
    : err.message || 'Internal server error.';
  return res.status(status).json({ error: message });
});

export default app;
