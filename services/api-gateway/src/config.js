import 'dotenv/config';

export const config = Object.freeze({
  PORT: Number.parseInt(process.env.GATEWAY_PORT || process.env.PORT, 10) || 8080,
  NODE_ENV: process.env.NODE_ENV || 'development',
  AUTH_SERVICE_URL: (process.env.AUTH_SERVICE_URL || 'http://localhost:3001').replace(/\/$/, ''),
  UPLOAD_SERVICE_URL: (process.env.UPLOAD_SERVICE_URL || 'http://localhost:3002').replace(/\/$/, ''),
  CORS_ORIGINS: (process.env.CORS_ORIGINS || process.env.CORS_ORIGIN || 'http://localhost:3000')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  TRUST_PROXY: process.env.TRUST_PROXY === 'true',
});
