import { lookup as dnsLookup } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';

const TIMEOUT_MS = 8000;
const MAX_RESPONSE_BYTES = 512 * 1024;
const NO_BODY = new Set([204, 205, 304]);

// Everything in the IANA special-purpose registry, and multicast.
const SPECIAL_IPV4 = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
]) {
  SPECIAL_IPV4.addSubnet(address, prefix, 'ipv4');
}
// Of IPv6 only 2000::/3 is public. What is excepted here includes the ranges
// that carry an IPv4 address inside, such as 6to4.
const GLOBAL_IPV6 = new BlockList();
GLOBAL_IPV6.addSubnet('2000::', 3, 'ipv6');
const SPECIAL_IPV6 = new BlockList();
for (const [address, prefix] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
]) {
  SPECIAL_IPV6.addSubnet(address, prefix, 'ipv6');
}

/** Whether an address belongs to a host on the public internet. */
export function isPublicAddress(address) {
  const family = isIP(address);
  if (family === 4) return !SPECIAL_IPV4.check(address, 'ipv4');
  if (family === 6) {
    return GLOBAL_IPV6.check(address, 'ipv6') && !SPECIAL_IPV6.check(address, 'ipv6');
  }
  return false;
}

/** The address of a request is not one that the API may call. */
export class ForbiddenAddressError extends Error {
  constructor() {
    super('The address is not on the public internet');
    this.name = 'ForbiddenAddressError';
  }
}

/** Resolves a name for a connection. What was checked is what gets connected to. */
function lookupPublic(hostname, options, callback) {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err);
    if (addresses.length === 0 || !addresses.every(({ address }) => isPublicAddress(address))) {
      return callback(new ForbiddenAddressError());
    }
    if (options.all) return callback(null, addresses);
    return callback(null, addresses[0].address, addresses[0].family);
  });
}

/**
 * A `fetch` for addresses that a customer typed in. Without its limits, anyone
 * who can configure a connection could make the API call services inside the
 * network it runs in (server-side request forgery).
 *
 * It uses https, connects only to public addresses, follows no redirect, and
 * gives up on answers that are slow or large.
 *
 * @param allowLocal For development: also http, and any address.
 */
export function createOutboundFetch({ allowLocal = false } = {}) {
  return (input, { method = 'GET', headers = {}, body, signal } = {}) =>
    new Promise((resolve, reject) => {
      const url = new URL(input);
      const isHttp = url.protocol === 'http:';
      if (url.protocol !== 'https:' && !(allowLocal && isHttp)) {
        throw new TypeError('The address must use https');
      }
      // No name is looked up for these, so `lookup` never sees them.
      const host = url.hostname.replace(/^\[|\]$/g, '');
      if (!allowLocal && isIP(host) && !isPublicAddress(host)) throw new ForbiddenAddressError();

      const timeout = AbortSignal.timeout(TIMEOUT_MS);
      const content = body === undefined || body === null ? undefined : body.toString();
      const request = (isHttp ? http : https).request(
        url,
        {
          method,
          headers: {
            ...Object.fromEntries(new Headers(headers)),
            ...(content !== undefined && { 'content-length': Buffer.byteLength(content) }),
          },
          agent: false,
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
          ...(!allowLocal && { lookup: lookupPublic }),
        },
        (response) => {
          const chunks = [];
          let size = 0;
          response.on('error', reject);
          response.on('data', (chunk) => {
            size += chunk.length;
            if (size > MAX_RESPONSE_BYTES) request.destroy(new Error('The answer is too large'));
            else chunks.push(chunk);
          });
          response.on('end', () => {
            const { statusCode: status, headers: received } = response;
            const { 'content-type': type } = received;
            resolve(
              new Response(NO_BODY.has(status) ? null : Buffer.concat(chunks), {
                status,
                headers: type ? { 'content-type': type } : {},
              }),
            );
          });
        },
      );
      request.on('error', reject);
      request.end(content);
    });
}
