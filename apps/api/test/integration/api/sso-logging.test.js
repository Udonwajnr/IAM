import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { createLogger } from '../../../src/lib/logger.js';
import { createSsoClient } from '../support/sso.js';
import { createTestApi } from '../support/test-api.js';

let output = '';
let api;
beforeAll(async () => {
  const destination = new Writable({
    write(chunk, _encoding, done) {
      output += chunk;
      done();
    },
  });
  api = await createTestApi({ logger: createLogger({ level: 'trace' }, destination) });
});
afterAll(() => api.close());

/** Everything written about an organization, in the log and in the audit log. */
const recordsOf = async ({ organizationId }) =>
  output + JSON.stringify(await api.auditEvents(organizationId));

it('keeps what OpenID Connect providers send out of all records', async () => {
  const sso = await createSsoClient(api);
  try {
    const subject = `subject-${randomUUID()}`;
    const email = `${randomUUID()}@corp.example`;
    await sso.link(subject);
    const claims = { sub: subject, email };
    const { url } = await sso.begin();
    const { tokens } = await sso.getTokens({}, { claims });
    const started = await sso.begin();
    const callback = sso.idp.signIn(started.url, claims);
    await started.browser.visit(callback);
    // Also when it fails, where an error could carry them.
    for (const answer of [{ nonce: 'wrong-nonce' }, { exp: 1 }, { key: sso.idp.createKey() }]) {
      await sso.signIn({}, { claims, ...answer });
    }
    expect(await sso.failures()).toHaveLength(3);

    const records = await recordsOf(sso);
    expect(records).toContain('Single sign-on was refused');
    for (const secret of [
      sso.idp.clientSecret,
      subject,
      email,
      'wrong-nonce',
      'upstream-access-token',
      'upstream-refresh-token',
      callback.searchParams.get('code'),
      callback.searchParams.get('state'),
      new URL(url).searchParams.get('state'),
      new URL(url).searchParams.get('nonce'),
      tokens.id_token,
      tokens.access_token,
      tokens.refresh_token,
    ]) {
      expect(records).not.toContain(secret);
    }
  } finally {
    await sso.close();
  }
});

it('keeps SAML assertions out of all records', async () => {
  const sso = await createSsoClient(api, { protocol: 'SAML' });
  const nameId = `subject-${randomUUID()}`;
  const email = `${randomUUID()}@corp.example`;
  await sso.link(nameId);
  const content = { nameId, attributes: { email } };
  const { browser, url } = await sso.begin();
  const { acsUrl, audience, requestId, relayState } = sso.idp.readRequest(url);
  const SAMLResponse = sso.idp.respond({ acsUrl, audience, requestId, ...content });
  const posted = await browser.postFromElsewhere(acsUrl, { SAMLResponse, RelayState: relayState });
  await browser.visit(posted.headers.location);
  for (const answer of [{ signs: [] }, { notOnOrAfter: -300 }, { afterSigning: () => '<a' }]) {
    await sso.signIn({}, { ...content, ...answer });
  }
  expect(await sso.failures()).toHaveLength(3);

  const records = await recordsOf(sso);
  for (const secret of [
    nameId,
    email,
    relayState,
    SAMLResponse.slice(0, 60),
    new URL(posted.headers.location, 'http://localhost').searchParams.get('result'),
    'saml:Assertion',
  ]) {
    expect(records).not.toContain(secret);
  }
});
