import app from './src/app.js';
import { connectDB, disconnectDB } from './src/config/database.js';
import { checkRedis, redis } from './src/config/redis.js';
import config from './src/config/config.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export async function startServer() {
  await connectDB();
  await checkRedis();
  console.log('[Auth] Redis connected');

  const server = app.listen(config.PORT, () => {
    console.log(`[Auth] Listening on port ${config.PORT}`);
  });

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[Auth] ${signal} received; shutting down`);
    server.close(async () => {
      await Promise.allSettled([
        redis.quit().catch(() => redis.disconnect()),
        disconnectDB(),
      ]);
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  return server;
}

const isMainModule = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMainModule) {
  startServer().catch((error) => {
    console.error('[Auth] Startup failed:', error.message);
    process.exit(1);
  });
}
