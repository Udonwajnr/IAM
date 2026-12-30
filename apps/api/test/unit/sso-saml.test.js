import { describe, expect, test } from '@jest/globals';
import { normalizeCertificate } from '../../src/modules/sso/certificates.js';
import { readIdpMetadata } from '../../src/modules/sso/saml-metadata.js';
import { createSamlProvider } from '../../src/modules/sso/saml-provider.js';
import { createServiceProvider } from '../../src/modules/sso/service-provider.js';
import { createCertificate } from '../support/certificates.js';
import { createSamlIdp } from '../support/saml-idp.js';

const DAY = 24 * 60 * 60 * 1000;
const serviceProvider = createServiceProvider({ issuer: 'https://id.example.com' });
const idp = createSamlIdp();
const otherKey = createCertificate();

function createReplayCache() {
  const known = new Set();
  return {
    remember: async (key) => {
      if (known.has(key)) return false;
      known.add(key);
      return true;
    },
  };
}

const connectionWith = (changes) => ({
  id: '018f0000-0000-7000-8000-000000000001',
  issuer: idp.entityId,
  ssoUrl: idp.ssoUrl,
  signingCertificates: [idp.certificate],
  subjectAttribute: null,
  ...changes,
});

/** Starts a sign-in, and returns a function that finishes it with a response. */
async function begin({ connection: changes, replayCache = createReplayCache() } = {}) {
  const connection = connectionWith(changes);
  const provider = createSamlProvider({ serviceProvider, replayCache });
  const startedAt = Date.now();
  const { url, checks } = await provider.start(connection, { state: 'state', signedInAfter: null });
  const request = idp.readRequest(url);
  const { requestId, acsUrl, audience } = request;
  const valid = { requestId, acsUrl, audience };
  return {
    request,
    checks,
    valid,
    respond: (response) => idp.respond({ ...valid, ...response }),
    finish: (samlResponse) => provider.finish(connection, { samlResponse, checks, startedAt }),
  };
}
async function finishWith(response, options) {
  const { respond, finish } = await begin(options);
  return finish(respond(response));
}
const expectRefusal = (promise, reason) => expect(promise).rejects.toMatchObject({ reason });

describe('requests', () => {
  test('names IdentityHub, the address for the answer and a random ID', async () => {
    const { request } = await begin();
    expect(request).toMatchObject({
      relayState: 'state',
      acsUrl: 'https://id.example.com/sso/saml/018f0000-0000-7000-8000-000000000001/acs',
      audience: 'https://id.example.com/sso/saml/018f0000-0000-7000-8000-000000000001',
      forceAuthn: false,
    });
    expect(request.requestId).toMatch(/^_[0-9a-f]{40}$/);
    expect((await begin()).request.requestId).not.toBe(request.requestId);
  });

  test('asks for a new sign-in when the client needs one', async () => {
    const provider = createSamlProvider({ serviceProvider, replayCache: createReplayCache() });
    const { url } = await provider.start(connectionWith(), { state: 's', signedInAfter: 1 });
    expect(idp.readRequest(url).forceAuthn).toBe(true);
  });
});

describe('valid responses', () => {
  test('returns the subject, attributes, time and method', async () => {
    const result = await finishWith({
      attributes: { email: 'ada@corp.example', groups: ['a', 'b'] },
      authnInstant: -120,
    });
    expect(result).toMatchObject({
      issuer: idp.entityId,
      subject: 'subject-1',
      // An attribute with several values is not one value.
      attributes: { email: 'ada@corp.example' },
      isEmailVerified: false,
      authenticationMethods: ['pwd'],
    });
    expect(Math.abs(result.authenticatedAt - (Date.now() - 120_000))).toBeLessThan(5000);
  });

  test.each([
    ['only the assertion', ['Assertion']],
    ['the assertion and then the response', ['Assertion', 'Response']],
  ])('accepts a signature on %s', async (_name, signs) => {
    await expect(finishWith({ signs })).resolves.toMatchObject({ subject: 'subject-1' });
  });

  test('claims a method only when the provider named one', async () => {
    const unspecified = 'urn:oasis:names:tc:SAML:2.0:ac:classes:unspecified';
    const mfa = 'https://refeds.org/profile/mfa';
    expect(await finishWith({ contextClass: unspecified })).toMatchObject({
      authenticationMethods: [],
    });
    expect(await finishWith({ contextClass: mfa })).toMatchObject({
      authenticationMethods: ['mfa'],
    });
  });

  test('accepts either key while the provider changes its certificate', async () => {
    const connection = { signingCertificates: [otherKey.certificate, idp.certificate] };
    await expect(finishWith({}, { connection })).resolves.toBeDefined();
    await expect(
      finishWith({ signingKey: otherKey.privateKey }, { connection }),
    ).resolves.toBeDefined();
  });

  test('reads the subject from an attribute when that is configured', async () => {
    const connection = { subjectAttribute: 'employeeId' };
    const nameIdFormat = 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress';
    const response = { nameIdFormat, attributes: { employeeId: '4711' } };
    await expect(finishWith(response, { connection })).resolves.toMatchObject({ subject: '4711' });
    await expectRefusal(finishWith({}, { connection }), 'SUBJECT_MISSING');
    await expectRefusal(
      finishWith({ attributes: { employeeId: ['1', '2'] } }, { connection }),
      'SUBJECT_MISSING',
    );
  });
});

describe('refused responses', () => {
  const wrong = 'https://evil.example/';
  test.each([
    ['no signature', { signs: [] }, 'INVALID_SIGNATURE'],
    ['a signature on the response only', { signs: ['Response'] }, 'INVALID_SIGNATURE'],
    ['a key of someone else', { signingKey: otherKey.privateKey }, 'INVALID_SIGNATURE'],
    [
      'content changed after signing',
      { afterSigning: (xml) => xml.replace('subject-1', 'subject-2') },
      'INVALID_SIGNATURE',
    ],
    ['another issuer', { issuer: wrong }, 'INVALID_ISSUER'],
    [
      'another issuer in the assertion only',
      { issuer: wrong, responseIssuer: idp.entityId },
      'INVALID_ISSUER',
    ],
    ['another audience', { audience: wrong }, 'INVALID_AUDIENCE'],
    ['no audience', { audience: null }, 'INVALID_AUDIENCE'],
    ['another destination', { destination: wrong }, 'INVALID_DESTINATION'],
    [
      'no destination in a signed response',
      { destination: null, signs: ['Assertion', 'Response'] },
      'INVALID_DESTINATION',
    ],
    ['another recipient', { recipient: wrong }, 'INVALID_RECIPIENT'],
    ['no recipient', { recipient: null }, 'INVALID_RECIPIENT'],
    ['another request', { inResponseTo: '_other' }, 'INVALID_IN_RESPONSE_TO'],
    ['no request', { inResponseTo: null }, 'INVALID_IN_RESPONSE_TO'],
    ['another request in the assertion', { subjectInResponseTo: '_other' }, 'INVALID_ASSERTION'],
    ['conditions that have expired', { notOnOrAfter: -120, confirmedUntil: 300 }, 'EXPIRED'],
    ['a confirmation that has expired', { confirmedUntil: -120 }, 'EXPIRED'],
    [
      'a session at the provider that is over',
      {
        beforeSigning: (xml) =>
          xml.replace(
            '<saml:AuthnStatement ',
            '<saml:AuthnStatement SessionNotOnOrAfter="2020-01-01T00:00:00Z" ',
          ),
      },
      'EXPIRED',
    ],
    ['conditions that are not valid yet', { notBefore: 120 }, 'EXPIRED'],
    ['an old assertion', { issuedAt: -3600 }, 'EXPIRED'],
    ['an error from the provider', { status: 'Responder', signs: [] }, 'REFUSED_BY_PROVIDER'],
    ['no name', { nameId: null }, 'SUBJECT_MISSING'],
    [
      'a name for one time only',
      { nameIdFormat: 'urn:oasis:names:tc:SAML:2.0:nameid-format:transient' },
      'SUBJECT_NOT_PERMANENT',
    ],
    [
      'an email address as the name',
      { nameIdFormat: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress' },
      'SUBJECT_NOT_PERMANENT',
    ],
    [
      'an email address without saying so',
      { nameId: 'ada@corp.example', nameIdFormat: null },
      'SUBJECT_NOT_PERMANENT',
    ],
    [
      'SHA-1 signatures',
      { algorithms: { signature: 'http://www.w3.org/2000/09/xmldsig#rsa-sha1' } },
      'WEAK_ALGORITHM',
    ],
    [
      'SHA-1 digests',
      { algorithms: { digest: 'http://www.w3.org/2000/09/xmldsig#sha1' } },
      'WEAK_ALGORITHM',
    ],
    [
      'an encrypted assertion',
      {
        signs: [],
        afterSigning: (xml) =>
          xml.replace(/<saml:Assertion.*<\/saml:Assertion>/s, '<saml:EncryptedAssertion/>'),
      },
      'ENCRYPTED_ASSERTION',
    ],
    [
      'no assertion',
      {
        signs: [],
        afterSigning: (xml) => xml.replace(/<saml:Assertion.*<\/saml:Assertion>/s, ''),
      },
      'INVALID_ASSERTION',
    ],
  ])('%s', async (_name, response, reason) => {
    await expectRefusal(finishWith(response), reason);
  });

  test('allows clocks to differ by up to a minute', async () => {
    await expect(finishWith({ notBefore: 40 })).resolves.toBeDefined();
    await expect(finishWith({ notOnOrAfter: -20 })).resolves.toBeDefined();
  });

  test('a certificate that has expired', async () => {
    const key = createCertificate({
      validFrom: new Date(Date.now() - 10 * DAY),
      validTo: new Date(Date.now() - DAY),
    });
    const connection = { signingCertificates: [key.certificate] };
    await expectRefusal(
      finishWith({ signingKey: key.privateKey }, { connection }),
      'CERTIFICATE_EXPIRED',
    );
  });

  test('an assertion that was used before, also with another request ID', async () => {
    const replayCache = createReplayCache();
    const first = await begin({ replayCache });
    const response = first.respond();
    await expect(first.finish(response)).resolves.toBeDefined();
    await expectRefusal(first.finish(response), 'REPLAYED');
    const second = await begin({ replayCache });
    await expectRefusal(second.finish(response), 'INVALID_IN_RESPONSE_TO');
  });

  test.each([
    ['a document type', (xml) => `<!DOCTYPE r [<!ENTITY e "x">]>${xml}`],
    ['an external entity', (xml) => `<!DOCTYPE r SYSTEM "file:///etc/passwd">${xml}`],
    ['an element that is not closed', (xml) => xml.slice(0, -5)],
    ['text instead of XML', () => 'hello'],
    ['another root', () => '<Response/>'],
    ['nothing', () => ''],
  ])('%s', async (_name, afterSigning) => {
    await expectRefusal(finishWith({ afterSigning }), 'MALFORMED_RESPONSE');
  });

  test('text that is not base64', async () => {
    await expectRefusal((await begin()).finish('<xml>'), 'MALFORMED_RESPONSE');
  });
});

describe('signature wrapping', () => {
  const forge = (assertion) =>
    assertion
      .replace(/<ds:Signature.*<\/ds:Signature>|<Signature.*<\/Signature>/s, '')
      .replace(/ID="[^"]*"/, 'ID="_forged"')
      .replace('subject-1', 'administrator');
  const extract = (xml) => xml.match(/<saml:Assertion.*<\/saml:Assertion>/s)[0];
  const wrap = (place) => ({
    afterSigning: (xml) => {
      const signed = extract(xml);
      return place({ xml, signed, forged: forge(signed) });
    },
  });

  test.each([
    ['before the signed one', ({ xml, signed, forged }) => xml.replace(signed, forged + signed)],
    ['after the signed one', ({ xml, signed, forged }) => xml.replace(signed, signed + forged)],
    [
      'around the signed one',
      ({ xml, signed, forged }) =>
        xml.replace(signed, forged.replace('</saml:Assertion>', `${signed}</saml:Assertion>`)),
    ],
    [
      'with the signed one in an extension',
      ({ xml, signed, forged }) =>
        xml
          .replace(signed, forged)
          .replace(
            '<samlp:Status>',
            `<samlp:Extensions>${signed}</samlp:Extensions><samlp:Status>`,
          ),
    ],
    [
      'in another namespace',
      ({ xml, signed }) => xml.replace(signed, `<x:Assertion xmlns:x="urn:x"/>${signed}`),
    ],
  ])('refuses a forged assertion %s', async (_name, place) => {
    await expectRefusal(finishWith(wrap(place)), 'INVALID_ASSERTION');
  });

  test('refuses a signature that was moved to a forged assertion', async () => {
    const response = wrap(({ xml, signed, forged }) => {
      const signature = signed.match(/<(?:ds:)?Signature.*<\/(?:ds:)?Signature>/s)[0];
      return xml.replace(signed, forged.replace('</saml:Issuer>', `</saml:Issuer>${signature}`));
    });
    await expectRefusal(finishWith(response), 'INVALID_SIGNATURE');
  });

  test('a comment inside the name does not cut it short', async () => {
    const result = await finishWith({
      beforeSigning: (xml) => xml.replace('subject-1', 'subject-1<!-- x -->.evil'),
    });
    expect(result.subject).toBe('subject-1.evil');
  });
});

describe('metadata of an identity provider', () => {
  test('gives the entity ID, address and certificates', () => {
    const metadata = idp.metadata({ certificates: [idp.certificate, otherKey.certificate] });
    expect(readIdpMetadata(metadata)).toEqual({
      issuer: idp.entityId,
      ssoUrl: idp.ssoUrl,
      signingCertificates: [idp.certificate, otherKey.certificate].map(normalizeCertificate),
    });
  });

  // Keycloak says so for everyone, also when it does not require it.
  test('accepts a provider that would like signed requests', () => {
    const xml = idp.metadata({ attributes: ' WantAuthnRequestsSigned="true"' });
    expect(readIdpMetadata(xml).issuer).toBe(idp.entityId);
  });

  test.each([
    ['XML that is broken', '<a>', /not valid XML/],
    ['a document type', `<!DOCTYPE a>${idp.metadata()}`, /not valid XML/],
    ['another document', '<a/>', /EntityDescriptor/],
    ['only another binding', idp.metadata({ binding: 'SOAP' }), /HTTP-Redirect/],
    ['a broken certificate', idp.metadata({ certificates: ['AAAA'] }), /X\.509/],
    [
      'a weak key',
      idp.metadata({ certificates: [createCertificate({ modulusLength: 1024 }).certificate] }),
      /2048/,
    ],
  ])('refuses %s', (_name, xml, message) => {
    expect(() => readIdpMetadata(xml)).toThrow(message);
  });

  test('IdentityHub describes itself for a connection', () => {
    const provider = createSamlProvider({ serviceProvider, replayCache: createReplayCache() });
    const xml = provider.getMetadata(connectionWith());
    expect(xml).toContain('entityID="https://id.example.com/sso/saml/018f');
    expect(xml).toContain('WantAssertionsSigned="true"');
    expect(xml).toContain('/acs"');
    expect(xml).not.toContain('SingleLogoutService');
  });
});
