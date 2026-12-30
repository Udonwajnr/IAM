import { createClient } from 'redis';

const MAX_RECONNECT_DELAY_MS = 5_000;

export function createRedis({ url, logger }) {
  const client = createClient({
    url,
    // Fail commands immediately while disconnected instead of queueing them.
    disableOfflineQueue: true,
    socket: {
      connectTimeout: 5_000,
      reconnectStrategy: (retries) => Math.min(2 ** retries * 100, MAX_RECONNECT_DELAY_MS),
    },
  });

  // Without a listener, a connection error would crash the process.
  client.on('error', (err) => logger.warn({ err }, 'Redis connection error'));
  client.on('ready', () => logger.info('Redis connected'));

  return {
    client,
    /** Resolves once connected; retries in the background until then. */
    connect: () => client.connect(),
    ping: () => client.ping(),
    close: async () => {
      if (client.isReady) {
        await client.close();
      } else if (client.isOpen) {
        client.destroy();
      }
    },
  };
}
