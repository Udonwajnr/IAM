import { createServer } from 'node:http';

/**
 * Serves the metrics on a port of their own, which only the monitoring system
 * should reach. They are not part of the public API: they tell how busy the
 * installation is, and how often sign-ins fail.
 */
export function createMetricsServer({ metrics, host, port, logger }) {
  const server = createServer(async (req, res) => {
    if (req.method !== 'GET' || req.url.split('?')[0] !== '/metrics') {
      res.writeHead(404).end();
      return;
    }
    try {
      const body = await metrics.read();
      res.writeHead(200, { 'Content-Type': metrics.contentType }).end(body);
    } catch (err) {
      logger.error({ err }, 'Metrics could not be collected');
      res.writeHead(500).end();
    }
  });

  return {
    /** The API works without it, so a port that is taken is not fatal. */
    start: () =>
      new Promise((resolve) => {
        server.once('error', (err) => {
          logger.error({ err, port }, 'Metrics are not available');
          resolve(null);
        });
        server.listen(port, host, () => {
          logger.info({ host, port: server.address().port }, 'Metrics listening');
          resolve(server.address());
        });
      }),
    close: () =>
      new Promise((resolve) => {
        if (!server.listening) return resolve();
        server.closeAllConnections();
        return server.close(() => resolve());
      }),
  };
}
