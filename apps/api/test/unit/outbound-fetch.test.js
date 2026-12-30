import { once } from 'node:events';
import { createServer } from 'node:http';
import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { createOutboundFetch, isPublicAddress } from '../../src/infrastructure/outbound-fetch.js';

test.each([
  ['8.8.8.8', true],
  ['172.15.0.1', true],
  ['2606:4700::1111', true],
  ['0.0.0.0', false],
  ['10.1.2.3', false],
  ['100.64.0.1', false],
  ['127.0.0.1', false],
  ['169.254.169.254', false],
  ['172.31.255.255', false],
  ['192.168.1.1', false],
  ['224.0.0.1', false],
  ['255.255.255.255', false],
  ['::1', false],
  ['::', false],
  ['fe80::1', false],
  ['fd00::1', false],
  ['ff02::1', false],
  ['::ffff:127.0.0.1', false],
  ['::ffff:8.8.8.8', false],
  ['64:ff9b::7f00:1', false],
  ['2002:7f00:1::', false],
  ['2001::1', false],
  ['2001:db8::1', false],
  ['example.com', false],
])('%s is public: %s', (address, isPublic) => {
  expect(isPublicAddress(address)).toBe(isPublic);
});

describe('requests', () => {
  let server;
  let base;
  let calls = 0;
  beforeAll(async () => {
    server = createServer((req, res) => {
      calls += 1;
      if (req.url === '/redirect') res.writeHead(302, { location: '/ok' }).end();
      else if (req.url === '/large') res.end(Buffer.alloc(600 * 1024));
      else res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `127.0.0.1:${server.address().port}`;
  });
  afterAll(() => server.close());

  test('never reach an internal address, by number or by name', async () => {
    const outboundFetch = createOutboundFetch();
    const before = calls;
    const port = base.split(':')[1];
    for (const host of [
      '127.0.0.1',
      '2130706433',
      '0x7f.1',
      '[::1]',
      '[::ffff:7f00:1]',
      'localhost',
    ]) {
      await expect(outboundFetch(`https://${host}:${port}/`)).rejects.toMatchObject({
        name: 'ForbiddenAddressError',
      });
    }
    expect(calls).toBe(before);
  });

  test('need https', async () => {
    await expect(createOutboundFetch()('http://example.com/')).rejects.toThrow('https');
    await expect(createOutboundFetch({ allowLocal: true })('file:///etc/passwd')).rejects.toThrow(
      'https',
    );
  });

  test('return answers without following redirects or reading without end', async () => {
    const outboundFetch = createOutboundFetch({ allowLocal: true });
    expect(await (await outboundFetch(`http://${base}/ok`)).json()).toEqual({ ok: true });
    expect((await outboundFetch(`http://${base}/redirect`)).status).toBe(302);
    await expect(outboundFetch(`http://${base}/large`)).rejects.toThrow('too large');
  });
});
