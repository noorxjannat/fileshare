import app from './app.js';
import { config } from './config.js';

const server = app.listen(config.PORT, () => {
  console.log(`[Gateway] Listening on port ${config.PORT}`);
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[Gateway] ${signal} received; shutting down`);
  server.close(() => process.exit(0));
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
