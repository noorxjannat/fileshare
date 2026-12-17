import express from 'express';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import mongoose from 'mongoose';
import config from './config/config.js';
import { checkRedis } from './config/redis.js';
import authRouter from './routes/auth.routes.js';
import adminRouter from './routes/admin.routes.js';

const app = express();
app.disable('x-powered-by');
if (config.TRUST_PROXY) app.set('trust proxy', 1);
app.use(express.json({ limit: '20kb' }));
app.use(cookieParser());
app.use(morgan(config.NODE_ENV === 'production' ? 'combined' : 'dev'));
app.use(cors({
  origin(origin, callback) {
    return callback(null, !origin || config.CORS_ORIGINS.includes(origin));
  },
  credentials: true,
}));

app.get('/health', async (_req, res) => {
  let redisStatus = 'down';
  try {
    await checkRedis();
    redisStatus = 'up';
  } catch {
    // Dependency details are intentionally not exposed to callers.
  }
  const mongoStatus = mongoose.connection.readyState === 1 ? 'up' : 'down';
  const healthy = redisStatus === 'up' && mongoStatus === 'up';
  return res.status(healthy ? 200 : 503).json({
    service: 'auth-service',
    status: healthy ? 'ok' : 'degraded',
    services: { mongodb: mongoStatus, redis: redisStatus },
  });
});

app.use('/api/auth', authRouter);
app.use('/api/admin', adminRouter);

app.use((_req, res) => res.status(404).json({ message: 'Route not found' }));

app.use((error, _req, res, next) => {
  console.error('[Auth] Unhandled request error:', error);
  if (res.headersSent) return next(error);
  const status = error.statusCode || error.status || 500;
  return res.status(status >= 500 ? 500 : status).json({
    message: status >= 500 ? 'Internal server error' : error.message,
  });
});

export default app;
