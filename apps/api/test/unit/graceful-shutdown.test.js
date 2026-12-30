import { once } from 'node:events';
import { createServer } from 'node:http';
import { jest } from '@jest/globals';
import pino from 'pino';
import { createShutdown } from '../../src/lib/graceful-shutdown.js';

const logger = pino({ level: 'silent' });

async function startServer(handler) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

describe('createShutdown', () => {
  it('finishes in-flight requests before closing resources, and runs once', async () => {
    const events = [];
    let finishRequest;
    const { server, url } = await startServer((_req, res) => {
      finishRequest = () => {
        events.push('response');
        res.end('done');
      };
    });
    const resource = { close: jest.fn(async () => events.push('resource closed')) };
    const shutdown = createShutdown({ server, resources: [resource], logger, timeoutMs: 5_000 });

    const requestStarted = once(server, 'request');
    const response = fetch(url);
    await requestStarted;
    const results = Promise.all([shutdown('first'), shutdown('second')]);
    finishRequest();

    expect(await (await response).text()).toBe('done');
    expect(await results).toEqual([true, true]);
    expect(events).toEqual(['response', 'resource closed']);
    expect(resource.close).toHaveBeenCalledTimes(1);
  });

  it('drops requests that exceed the timeout and reports an unclean shutdown', async () => {
    const { server, url } = await startServer(() => {});
    const shutdown = createShutdown({ server, resources: [], logger, timeoutMs: 20 });

    const requestStarted = once(server, 'request');
    const outcome = fetch(url).then(
      () => 'completed',
      () => 'dropped',
    );
    await requestStarted;

    expect(await shutdown('test')).toBe(false);
    expect(await outcome).toBe('dropped');
  });
});
