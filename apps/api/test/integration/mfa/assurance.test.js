import request from 'supertest';
import { ACR } from '../../../src/modules/mfa/assurance.js';
import { codeFor, setupCodeFor } from '../support/mfa.js';
import {
  ageSignIns,
  answerOf,
  createBrowser,
  createClient,
  interactionIdOf,
  validateIdToken,
} from '../support/oauth.js';
import { createSsoClient } from '../support/sso.js';
import { createTestApi } from '../support/test-api.js';

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const createOidcClient = () => createClient(api, { oidcScopes: ['openid'] });

/** Goes from the second factor step to tokens. */
async function finish(client, browser, id, step, body) {
  let res = await browser.interact(id, step, body);
  if (res.body.step === 'RECOVERY_CODES') res = await browser.interact(id, 'continue');
  if (res.body.step === 'CONSENT') {
    res = await browser.interact(id, 'approve', {
      endUserId: res.body.account.id,
      scopes: res.body.scopes.map(({ key }) => key),
    });
  }
  const { code } = answerOf(res.body.redirectTo);
  const { body: tokens } = await client.exchange(code);
  return { tokens, claims: await validateIdToken(api, client, tokens.id_token) };
}

/** Signs in with a second factor because the client asks for it. */
async function signInWithMfa(client, browser = createBrowser(api.app)) {
  const { id, res } = await client.signIn(browser, { scope: 'openid', acr_values: ACR.MFA });
  expect(res.body).toMatchObject({ step: 'SECOND_FACTOR', isEnrollment: true });
  const { secret } = (await browser.interact(id, 'mfa-setup')).body;
  const totpCode = setupCodeFor(secret);
  return {
    browser,
    secret,
    ...(await finish(client, browser, id, 'mfa-setup/verify', { totpCode })),
  };
}

describe('acr', () => {
  it('says that one factor was used, also when another is set up', async () => {
    const client = await createOidcClient();
    const browser = createBrowser(api.app);
    const first = await client.getTokens(browser, { scope: 'openid' });
    const { acr, amr } = await validateIdToken(api, client, first.id_token);
    expect({ acr, amr }).toEqual({ acr: ACR.SINGLE_FACTOR, amr: ['pwd'] });

    // Set up elsewhere. The sign-in in this browser did not use it.
    await signInWithMfa(client);
    const later = await client.getTokens(browser, { scope: 'openid' });
    const claims = await validateIdToken(api, client, later.id_token);
    expect(claims).toMatchObject({ acr: ACR.SINGLE_FACTOR, amr: ['pwd'] });
  });

  it('says that two were used, also after refreshing and to an API', async () => {
    const client = await createOidcClient();
    const { tokens, claims } = await signInWithMfa(client);
    expect(claims).toMatchObject({ acr: ACR.MFA, amr: ['pwd', 'otp', 'mfa'] });
    const { body: active } = await client.call('introspect', { token: tokens.access_token });
    expect(active).toMatchObject({ acr: ACR.MFA, auth_time: claims.auth_time });
    const { body: refreshed } = await client.refresh(tokens.refresh_token);
    const again = await validateIdToken(api, client, refreshed.id_token);
    expect(again).toMatchObject({ acr: ACR.MFA, auth_time: claims.auth_time });
  });

  it('is in the metadata, with the values that exist', async () => {
    const { body } = await request(api.app).get('/.well-known/openid-configuration');
    expect(body.acr_values_supported).toEqual([ACR.SINGLE_FACTOR, ACR.MFA]);
    expect(body.claims_supported).toContain('acr');
  });
});

describe('acr_values', () => {
  it('asks someone again who signed in with less, and then not any more', async () => {
    const client = await createOidcClient();
    const browser = createBrowser(api.app);
    await client.getTokens(browser, { scope: 'openid' });
    const request = { scope: 'openid', acr_values: ACR.MFA };
    const silent = await browser.authorize(client.parameters({ ...request, prompt: 'none' }));
    expect(answerOf(silent.headers.location).error).toBe('login_required');
    await signInWithMfa(client, browser);
    const next = await browser.authorize(client.parameters({ ...request, prompt: 'none' }));
    expect(answerOf(next.headers.location)).toHaveProperty('code');
  });

  it.each([
    ['unknown values', 'urn:example:gold high'],
    ['a preference for one factor', `${ACR.SINGLE_FACTOR} ${ACR.MFA}`],
  ])('does not ask for more because of %s', async (_name, acrValues) => {
    const client = await createOidcClient();
    const parameters = { scope: 'openid', acr_values: acrValues };
    const { id_token: idToken } = await client.getTokens(undefined, parameters);
    expect((await validateIdToken(api, client, idToken)).acr).toBe(ACR.SINGLE_FACTOR);
  });

  it('is refused when it is malformed', async () => {
    const client = await createOidcClient();
    const res = await createBrowser(api.app).authorize(client.parameters({ acr_values: 'a  b' }));
    expect(answerOf(res.headers.location).error).toBe('invalid_request');
  });
});

describe('max_age', () => {
  it('counts from the first factor, and a new sign-in asks for both', async () => {
    const client = await createOidcClient();
    const { browser, secret } = await signInWithMfa(client);
    await ageSignIns(api, client, 600);
    const parameters = client.parameters({ scope: 'openid', max_age: '300' });
    const id = interactionIdOf(await browser.authorize(parameters));
    expect((await browser.interact(id)).body.step).toBe('SIGN_IN');
    const startedAt = Math.floor(Date.now() / 1000);
    const { res } = await (async () => ({
      res: await browser.interact(id, 'sign-in', {
        email: client.endUser.email,
        password: 'correct horse battery staple',
      }),
    }))();
    expect(res.body.step).toBe('SECOND_FACTOR');
    const { claims } = await finish(client, browser, id, 'mfa', { totpCode: codeFor(secret) });
    expect(claims.auth_time).toBeGreaterThanOrEqual(startedAt);
    expect(claims.acr).toBe(ACR.MFA);
  });
});

describe('trusting the second factor of an identity provider', () => {
  const TIME_SYNC = 'urn:oasis:names:tc:SAML:2.0:ac:classes:TimeSyncToken';

  it('is set up for each connection, and recorded', async () => {
    const sso = await createSsoClient(api, { protocol: 'SAML' });
    const change = (saml) => sso.admin.patch(sso.connectionPath, { saml });
    expect(sso.connection.saml.trustedMfaContexts).toEqual([]);
    const { status, body } = await change({ trustedMfaContexts: [TIME_SYNC] });
    expect([status, body.saml.trustedMfaContexts]).toEqual([200, [TIME_SYNC]]);
    const [event] = await api.auditEvents(sso.organizationId, 'sso_connection.updated');
    expect(event.metadata.trustedMfaContexts).toEqual([TIME_SYNC]);
    // These say that there was a password, or nothing.
    for (const name of ['unspecified', 'Password', 'PasswordProtectedTransport']) {
      const value = `urn:oasis:names:tc:SAML:2.0:ac:classes:${name}`;
      expect((await change({ trustedMfaContexts: [value] })).status).toBe(400);
    }
  });

  it('decides over SAML whether people are asked here', async () => {
    const sso = await createSsoClient(api, { protocol: 'SAML' });
    await sso.link();
    await sso.admin.put(`${sso.path}/mfa-policy`, {
      members: { requirement: 'OPTIONAL' },
      endUsers: { requirement: 'REQUIRED' },
    });
    const answer = { contextClass: TIME_SYNC };
    expect((await sso.signInToStep({}, answer)).step.step).toBe('SECOND_FACTOR');
    await sso.admin.patch(sso.connectionPath, { saml: { trustedMfaContexts: [TIME_SYNC] } });
    const { tokens } = await sso.getTokens({}, answer);
    const claims = await validateIdToken(api, sso.client, tokens.id_token);
    expect(claims.acr).toBe(ACR.MFA);
    expect(claims.amr).toContain('mfa');
  });
});
