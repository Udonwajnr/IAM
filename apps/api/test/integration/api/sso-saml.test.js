import { randomUUID } from 'node:crypto';
import { createCertificate } from '../../support/certificates.js';
import { createBrowser, validateIdToken } from '../support/oauth.js';
import { createSsoClient } from '../support/sso.js';
import { createTestApi } from '../support/test-api.js';

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());
const setUp = (options) => createSsoClient(api, { protocol: 'SAML', ...options });

it('signs someone in, and gives the client tokens of IdentityHub only', async () => {
  const sso = await setUp();
  await sso.link();
  const { tokens, endUserId } = await sso.getTokens({ parameters: { nonce: 'client-nonce' } });
  const claims = await validateIdToken(api, sso.client, tokens.id_token);
  expect(claims).toMatchObject({ sub: endUserId, nonce: 'client-nonce', amr: ['pwd'] });
  expect(Math.abs(claims.auth_time - Date.now() / 1000)).toBeLessThan(10);
  expect(endUserId).toBe(sso.client.endUser.id);
  expect(JSON.stringify(await api.auditEvents(sso.organizationId))).not.toContain('subject-1');
});

it('creates an account from mapped attributes, never with a verified address', async () => {
  const sso = await setUp({
    connection: {
      createsEndUsers: true,
      attributeMapping: { email: 'urn:mail', name: 'displayName', username: null },
    },
  });
  await sso.addDomain('saml-corp.example');
  const email = `${randomUUID()}@saml-corp.example`;
  const attributes = {
    'urn:mail': email,
    displayName: 'Ada Lovelace',
    preferred_username: 'ada',
    email_verified: 'true',
    roles: 'admin',
  };
  await sso.signIn({}, { attributes });
  const { endUser } = await api.db.endUserIdentity.findFirst({
    where: { ssoConnectionId: sso.connection.id },
    include: { endUser: true },
  });
  expect(endUser).toMatchObject({
    email,
    emailVerifiedAt: null,
    name: 'Ada Lovelace',
    username: null,
    metadata: {},
  });
});

describe('answers that are not valid', () => {
  const evil = 'https://evil.example/';
  const { privateKey: signingKey } = createCertificate();
  it.each([
    ['without a signature', { signs: [] }, 'INVALID_SIGNATURE'],
    ['signed by someone else', { signingKey }, 'INVALID_SIGNATURE'],
    ['from another issuer', { issuer: evil }, 'INVALID_ISSUER'],
    ['for another audience', { audience: evil }, 'INVALID_AUDIENCE'],
    ['for another destination', { destination: evil }, 'INVALID_DESTINATION'],
    ['for another recipient', { recipient: evil }, 'INVALID_RECIPIENT'],
    ['that expired', { notOnOrAfter: -300 }, 'EXPIRED'],
    ['to another request', { inResponseTo: '_other' }, 'INVALID_IN_RESPONSE_TO'],
    ['that nobody asked for', { inResponseTo: null }, 'INVALID_IN_RESPONSE_TO'],
    ['that are not XML', { afterSigning: () => '<a' }, 'MALFORMED_RESPONSE'],
  ])('%s sign nobody in', async (_name, answer, reason) => {
    const sso = await setUp();
    await sso.link();
    const { step } = await sso.signInToStep({}, answer);
    expect(step).toMatchObject({ step: 'SIGN_IN', sso: { problem: 'FAILED' } });
    expect(await sso.failures()).toEqual([reason]);
    const { organizationId } = sso;
    expect(await api.db.endUserSession.count({ where: { organizationId } })).toBe(0);
  });

  it('without the attributes that a new account needs create none', async () => {
    const sso = await setUp({ connection: { createsEndUsers: true } });
    const { step } = await sso.signInToStep({}, { attributes: { name: 'Ada' } });
    expect(step.sso.problem).toBe('NO_ACCESS');
    expect(await sso.failures()).toEqual(['EMAIL_MISSING']);
  });
});

describe('the transaction', () => {
  const expectPage = (res) => {
    expect(res.status).toBe(400);
    expect(res.type).toBe('text/html');
  };
  const answer = (sso, url, changes) => {
    const { acsUrl, audience, requestId, relayState } = sso.idp.readRequest(url);
    const SAMLResponse = sso.idp.respond({ acsUrl, audience, requestId, ...changes });
    return { acsUrl, form: { SAMLResponse, RelayState: relayState } };
  };

  it('can be used once, and so can its result', async () => {
    const sso = await setUp();
    await sso.link();
    const { browser, url } = await sso.begin();
    const { acsUrl, form } = answer(sso, url);
    const posted = await browser.postFromElsewhere(acsUrl, form);
    expect(posted.status).toBe(303);
    expect(posted.headers['set-cookie']).toBeUndefined();
    expectPage(await browser.postFromElsewhere(acsUrl, form));
    expect((await browser.visit(posted.headers.location)).status).toBe(303);
    expectPage(await browser.visit(posted.headers.location));
  });

  it.each([
    ['unknown', 'A'.repeat(43)],
    ['an address', 'https://evil.example/'],
    ['missing', undefined],
  ])('is refused when RelayState is %s', async (_name, RelayState) => {
    const sso = await setUp();
    const { browser, url } = await sso.begin();
    const { acsUrl, form } = answer(sso, url);
    expectPage(await browser.postFromElsewhere(acsUrl, { ...form, RelayState }));
  });

  it('does not accept an assertion again in a new transaction', async () => {
    const sso = await setUp();
    await sso.link();
    const first = await sso.begin();
    const { form } = answer(sso, first.url);
    const second = await sso.begin({ browser: first.browser });
    const { acsUrl, relayState } = sso.idp.readRequest(second.url);
    const posted = await first.browser.postFromElsewhere(acsUrl, {
      ...form,
      RelayState: relayState,
    });
    await first.browser.visit(posted.headers.location);
    expect(await sso.failures()).toEqual(['INVALID_IN_RESPONSE_TO']);
  });

  it('does not sign in another person with the answer for an attacker', async () => {
    const sso = await setUp();
    await sso.link();
    const { url } = await sso.begin();
    const { acsUrl, form } = answer(sso, url);
    const victim = createBrowser(api.app);
    await victim.authorize(sso.client.parameters());
    const posted = await victim.postFromElsewhere(acsUrl, form);
    expectPage(await victim.visit(posted.headers.location));
    expect(await sso.failures()).toEqual(['BROWSER_OR_REQUEST_UNKNOWN']);
    const { organizationId } = sso;
    expect(await api.db.endUserSession.count({ where: { organizationId } })).toBe(0);
  });

  it('does not accept an answer for the connection of another organization', async () => {
    const mine = await setUp();
    const target = await setUp({ idp: mine.idp });
    await target.link();
    // The same provider, and a valid assertion, but made for someone else.
    const { url: mineUrl } = await mine.begin();
    const { form } = answer(mine, mineUrl);
    const { browser, url } = await target.begin();
    const { acsUrl, relayState, requestId } = mine.idp.readRequest(url);
    expectPage(await browser.postFromElsewhere(acsUrl, form));
    const stolen = answer(mine, mineUrl, {
      acsUrl,
      requestId,
      audience: mine.connection.saml.entityId,
    });
    const posted = await browser.postFromElsewhere(acsUrl, {
      ...stolen.form,
      RelayState: relayState,
    });
    await browser.visit(posted.headers.location);
    expect(await target.failures()).toEqual(['INVALID_AUDIENCE']);
  });

  it('is worth nothing when the connection is disabled before the end', async () => {
    const sso = await setUp();
    await sso.link();
    const { browser, url } = await sso.begin();
    const { acsUrl, form } = answer(sso, url);
    const { location } = (await browser.postFromElsewhere(acsUrl, form)).headers;
    await sso.admin.post(`${sso.connectionPath}/disable`);
    await browser.visit(location);
    expect(await sso.failures()).toEqual(['CONNECTION_NOT_ACTIVE']);
    const { organizationId } = sso;
    expect(await api.db.endUserSession.count({ where: { organizationId } })).toBe(0);
  });

  it('has a result that only its own connection accepts', async () => {
    const [sso, other] = [await setUp(), await setUp()];
    await sso.link();
    const { browser, url } = await sso.begin();
    const { acsUrl, form } = answer(sso, url);
    const { location } = (await browser.postFromElsewhere(acsUrl, form)).headers;
    const elsewhere = location.replace(sso.connection.id, other.connection.id);
    expect(elsewhere).not.toBe(location);
    expectPage(await browser.visit(elsewhere));
  });

  it('is refused when the form is too large or repeats a field', async () => {
    const sso = await setUp();
    const { browser, url } = await sso.begin();
    const { acsUrl, form } = answer(sso, url);
    const large = { ...form, SAMLResponse: 'A'.repeat(300_000) };
    expectPage(await browser.postFromElsewhere(acsUrl, large));
    const { SAMLResponse, RelayState } = form;
    const repeated = new URLSearchParams([
      ['SAMLResponse', SAMLResponse],
      ['RelayState', RelayState],
      ['RelayState', RelayState],
    ]);
    expectPage(await browser.postFromElsewhere(acsUrl, repeated.toString()));
  });
});

it('asks for a new sign-in when the client does, and checks that there was one', async () => {
  const sso = await setUp();
  await sso.link();
  const options = { parameters: { prompt: 'login' } };
  const started = await sso.begin(options);
  expect(sso.idp.readRequest(started.url).forceAuthn).toBe(true);
  await sso.finish(started, { authnInstant: -3600 });
  expect(await sso.failures()).toEqual(['NOT_RECENT']);
  expect((await sso.signInToStep(options)).step.step).toBe('CONSENT');
});

it('accepts the old and the new certificate of a provider while it changes', async () => {
  const sso = await setUp();
  await sso.link();
  const next = createCertificate();
  const signIn = async (signingKey) =>
    (await sso.signInToStep({}, { signingKey })).step.step ?? 'DONE';
  expect(await signIn(next.privateKey)).toBe('SIGN_IN');
  const replace = (signingCertificates) =>
    sso.admin.patch(sso.connectionPath, { saml: { signingCertificates } });
  expect((await replace([sso.idp.certificate, next.certificate])).status).toBe(200);
  expect(await signIn(next.privateKey)).toBe('CONSENT');
  expect(await signIn(sso.idp.privateKey)).toBe('CONSENT');
  await replace([next.certificate]);
  expect(await signIn(sso.idp.privateKey)).toBe('SIGN_IN');
});
