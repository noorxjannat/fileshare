import Redis from 'ioredis';

let queueClient = null;
let securityClient = null;

function redisOptions(url, overrides = {}) {
  const options = {
    maxRetriesPerRequest: null,
    lazyConnect: true,
    ...overrides,
  };
  if (url?.startsWith('rediss://')) options.tls = { ...(options.tls || {}) };
  return options;
}

export function createRedisConnection(url = process.env.REDIS_URL, overrides = {}) {
  if (!url) throw new Error('REDIS_URL environment variable is required.');
  const client = new Redis(url, redisOptions(url, overrides));
  client.on('error', (err) => console.error('[Redis] Connection error:', err.message));
  return client;
}

export function getRedisClient() {
  if (!queueClient) queueClient = createRedisConnection();
  return queueClient;
}

// Use a separate non-blocking client for request-time security lookups. BullMQ's
// queue connection must keep maxRetriesPerRequest=null for blocking operations.
export function getSecurityRedisClient() {
  if (!securityClient) {
    securityClient = createRedisConnection(process.env.REDIS_URL, { maxRetriesPerRequest: 1 });
  }
  return securityClient;
}

export async function connectRedis(url = process.env.REDIS_URL) {
  if (!queueClient) queueClient = createRedisConnection(url);
  if (!securityClient) securityClient = createRedisConnection(url, { maxRetriesPerRequest: 1 });

  const clients = [queueClient, securityClient];
  await Promise.all(clients.map(async (client) => {
    if (client.status === 'wait') await client.connect();
    await client.ping();
  }));
  return queueClient;
}

export async function disconnectRedis() {
  const clients = [queueClient, securityClient].filter(Boolean);
  queueClient = null;
  securityClient = null;
  await Promise.all(clients.map((client) => {
    if (client.status === 'end') return Promise.resolve();
    return client.quit().catch(() => client.disconnect());
  }));
}

export function getRedisStatus() {
  return queueClient?.status || 'disconnected';
}
