import dotenv from 'dotenv';

dotenv.config();

const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI;
const jwtSecret = process.env.JWT_SECRET;

if (!mongoUri) {
  throw new Error('MONGO_URI (or MONGODB_URI) is required.');
}
if (!jwtSecret || jwtSecret.length < 32 || jwtSecret.startsWith('replace-this-')) {
  throw new Error('JWT_SECRET is required and must contain at least 32 characters.');
}

const config = Object.freeze({
  MONGO_URI: mongoUri,
  JWT_SECRET: jwtSecret,
  JWT_ACCESS_TTL: process.env.JWT_ACCESS_TTL || '15m',
  JWT_REFRESH_TTL: process.env.JWT_REFRESH_TTL || '7d',
  JWT_RESET_TTL: process.env.JWT_RESET_TTL || '10m',
  REDIS_URL: process.env.REDIS_URL || 'redis://127.0.0.1:6379',
  PORT: Number.parseInt(process.env.AUTH_SERVICE_PORT || process.env.PORT, 10) || 3001,
  NODE_ENV: process.env.NODE_ENV || 'development',
  TRUST_PROXY: process.env.AUTH_TRUST_PROXY === 'true',
  CORS_ORIGINS: (process.env.CORS_ORIGINS || process.env.CORS_ORIGIN || 'http://localhost:3000')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  COOKIE_SECURE: process.env.COOKIE_SECURE === 'true' || process.env.NODE_ENV === 'production',
  COOKIE_SAME_SITE: process.env.COOKIE_SAME_SITE || 'strict',
  SMTP_HOST: process.env.SMTP_HOST,
  SMTP_PORT: Number.parseInt(process.env.SMTP_PORT, 10) || 587,
  SMTP_SECURE: process.env.SMTP_SECURE === 'true',
  SMTP_USER: process.env.SMTP_USER,
  SMTP_PASS: process.env.SMTP_PASS,
  SMTP_FROM: process.env.SMTP_FROM || process.env.SMTP_USER,
});

export default config;
