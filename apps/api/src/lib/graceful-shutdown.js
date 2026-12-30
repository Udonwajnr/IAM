/**
 * Returns a function that stops accepting connections, waits for in-flight
 * requests, then closes resources. Requests still running after `timeoutMs`
 * are dropped. Resolves to true when everything finished cleanly.
 */
export function createShutdown({ server, resources, logger, timeoutMs }) {
  let shutdownPromise;

  async function shutdown(reason) {
    logger.info({ reason }, 'Shutting down');
    let clean = true;

    const forceClose = setTimeout(() => {
      clean = false;
      logger.error({ timeoutMs }, 'Requests did not finish in time; closing connections');
      server.closeAllConnections();
    }, timeoutMs);

    if (server.listening) {
      await new Promise((resolve) => server.close(resolve));
    }
    clearTimeout(forceClose);

    const results = await Promise.allSettled(resources.map((resource) => resource.close()));
    for (const { status, reason: err } of results) {
      if (status === 'rejected') {
        clean = false;
        logger.error({ err }, 'Failed to close a resource');
      }
    }

    logger.info('Shutdown complete');
    return clean;
  }

  return (reason) => {
    shutdownPromise ??= shutdown(reason);
    return shutdownPromise;
  };
}
