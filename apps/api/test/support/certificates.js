import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';

// Just enough DER to make a self-signed certificate, so that no private key has
// to be kept in the repository, and tests can choose when it is valid.
const der = (tag, ...parts) => {
  const content = Buffer.concat(parts);
  const { length } = content;
  const header =
    length < 128 ? [length] : length < 256 ? [0x81, length] : [0x82, length >> 8, length & 255];
  return Buffer.concat([Buffer.from([tag, ...header]), content]);
};
const sequence = (...parts) => der(0x30, ...parts);
const SHA256_WITH_RSA = sequence(der(0x06, Buffer.from('2a864886f70d01010b', 'hex')), der(0x05));
const COMMON_NAME = der(0x06, Buffer.from('550403', 'hex'));
const nameOf = (text) => sequence(der(0x31, sequence(COMMON_NAME, der(0x0c, Buffer.from(text)))));
const timeOf = (date) => der(0x18, Buffer.from(date.toISOString().replace(/[-:T]|\.\d+/g, '')));
const DAY = 24 * 60 * 60 * 1000;

/** Returns `{ privateKey, certificate }`, both as PEM. */
export function createCertificate({
  name = 'Test identity provider',
  validFrom = new Date(Date.now() - DAY),
  validTo = new Date(Date.now() + 365 * DAY),
  modulusLength = 2048,
} = {}) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength });
  const body = sequence(
    der(0x02, Buffer.concat([Buffer.from([1]), randomBytes(8)])),
    SHA256_WITH_RSA,
    nameOf(name),
    sequence(timeOf(validFrom), timeOf(validTo)),
    nameOf(name),
    publicKey.export({ type: 'spki', format: 'der' }),
  );
  const signature = der(0x03, Buffer.from([0]), sign('sha256', body, privateKey));
  const base64 = sequence(body, SHA256_WITH_RSA, signature).toString('base64');
  return {
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    certificate: `-----BEGIN CERTIFICATE-----\n${base64.match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----`,
  };
}
