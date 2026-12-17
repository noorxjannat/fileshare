import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { config } from './config.js';

const app = express();
app.disable('x-powered-by');
if (config.TRUST_PROXY) app.set('trust proxy', 1);

app.use(cors({
  origin(origin, callback) {
    return callback(null, !origin || config.CORS_ORIGINS.includes(origin));
  },
  credentials: true,
}));
app.use((req, res, next) => {
  req.requestId = req.get('x-request-id') || crypto.randomUUID();
  res.setHeader('x-request-id', req.requestId);
  // Never trust identity headers supplied by an external client.
  delete req.headers['x-user-id'];
  delete req.headers['x-session-id'];
  delete req.headers['x-authenticated-user'];
  delete req.headers['x-internal-service-token'];
  next();
});
app.use(morgan(config.NODE_ENV === 'production' ? 'combined' : 'dev'));

async function checkService(baseUrl) {
  try {
    const response = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(2500) });
    return { status: response.ok ? 'up' : 'degraded', httpStatus: response.status };
  } catch {
    return { status: 'down' };
  }
}

app.get('/health', async (_req, res) => {
  const [auth, upload] = await Promise.all([
    checkService(config.AUTH_SERVICE_URL),
    checkService(config.UPLOAD_SERVICE_URL),
  ]);
  const healthy = auth.status === 'up' && upload.status === 'up';
  return res.status(healthy ? 200 : 503).json({
    service: 'api-gateway',
    status: healthy ? 'ok' : 'degraded',
    services: { auth, upload },
  });
});

function proxyError(serviceName) {
  return (error, req, res) => {
    console.error(`[Gateway] ${serviceName} proxy error for ${req.method} ${req.originalUrl}:`, error.message);
    if (res.headersSent) return;
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      error: `${serviceName} is temporarily unavailable.`,
      requestId: req.requestId,
    }));
  };
}

const authProxy = createProxyMiddleware({
  target: config.AUTH_SERVICE_URL,
  changeOrigin: true,
  xfwd: true,
  proxyTimeout: 30000,
  timeout: 30000,
  pathFilter: (pathname) =>
    pathname === '/api/auth' || pathname.startsWith('/api/auth/') ||
    pathname === '/api/admin' || pathname.startsWith('/api/admin/'),
  on: {
    proxyReq(proxyReq, req) {
      proxyReq.setHeader('x-request-id', req.requestId);
    },
    error: proxyError('Authentication service'),
  },
});

const uploadProxy = createProxyMiddleware({
  target: config.UPLOAD_SERVICE_URL,
  changeOrigin: true,
  xfwd: true,
  proxyTimeout: 120000,
  timeout: 120000,
  // The request body is intentionally not parsed by the gateway. Multipart CSV
  // uploads stream directly to the upload service without buffering twice.
  pathFilter: (pathname) => pathname === '/api/imports' || pathname.startsWith('/api/imports/'),
  on: {
    proxyReq(proxyReq, req) {
      proxyReq.setHeader('x-request-id', req.requestId);
    },
    error: proxyError('Upload service'),
  },
});

app.use(authProxy);
app.use(uploadProxy);

app.use((_req, res) => res.status(404).json({ error: 'Route not found.' }));
app.use((error, _req, res, next) => {
  console.error('[Gateway] Unhandled error:', error.message);
  if (res.headersSent) return next(error);
  return res.status(500).json({ error: 'Gateway internal error.' });
});

export default app;
