import { createOidcIdp } from '../../support/oidc-idp.js';
import { codeFor, setupCodeFor, wrongCodeFor } from '../support/mfa.js';
import {
  createBrowser,
  createClient,
  interactionIdOf,
  PASSWORD,
  validateIdToken,
} from '../support/oauth.js';
import { createSsoClient } from '../support/sso.js';
import { createTestApi, statusesOf } from '../support/test-api.js';

let api;
let idp;
beforeAll(async () => {
  [api, idp] = await Promise.all([createTestApi(), createOidcIdp()]);
});
afterAll(() => Promise.all([api.close(), idp.close()]));

const requireMfa = (context, level = 'organization') =>
  level === 'organization'
    ? api.store.mfaPolicies.saveForOrganization({
        organizationId: context.organizationId,
        changes: { endUserRequirement: 'REQUIRED' },
      })
    : api.store.mfaPolicies.saveForApplication({
        ...context,
        changes: { endUserRequirement: 'REQUIRED' },
      });
const pathOf = ({ organizationId, applicationId }) =>
  `/organizations/${organizationId}/applications/${applicationId}/auth`;
const login = ({ context, endUser: { email } }) =>
  api.asStranger().post(`${pathOf(context)}/login`, { email, password: PASSWORD });
const challenge = (context, step, body) =>
  api.asStranger().post(`${pathOf(context)}/mfa/challenge/${step}`, body);
const sessionsOf = ({ endUser }) =>
  api.db.endUserSession.count({ where: { endUserId: endUser.id } });

/** A client whose end user has an authenticator, set up in the required way. */
async function createEnrolled(options) {
  const client = await createClient(api, { oidcScopes: ['openid'], ...options });
  await requireMfa(client.context);
  const { challengeToken } = (await login(client)).body.mfa;
  const { secret } = (await challenge(client.context, 'setup', { challengeToken })).body;
  const res = await challenge(client.context, 'setup/verify', {
    challengeToken,
    totpCode: setupCodeFor(secret),
  });
  if (res.status !== 200) throw new Error(`Setup failed: ${res.text}`);
  return { ...client, secret, enrolled: res.body };
}

describe('signing in through the API of an application', () => {
  it.each(['organization', 'application'])('asks when the %s requires it', async (level) => {
    const client = await createClient(api);
    expect((await login(client)).body).toHaveProperty('accessToken');
    await requireMfa(client.context, level);
    const { body } = await login(client);
    expect(body).toMatchObject({ mfa: { step: 'ENROLL' } });
    expect(body).not.toHaveProperty('accessToken');
    expect(await sessionsOf(client)).toBe(1);
  });

  it('does not let an application take back what the organization requires', async () => {
    const client = await createClient(api);
    await requireMfa(client.context);
    await api.store.mfaPolicies.saveForApplication({
      ...client.context,
      changes: { endUserRequirement: 'OPTIONAL' },
    });
    expect((await login(client)).body).toHaveProperty('mfa');
  });

  it('leaves other organizations and applications alone', async () => {
    const [one, other] = await Promise.all([createClient(api), createClient(api)]);
    const sibling = await createClient(api, {
      organization: one.organization,
      endUser: one.endUser,
    });
    await requireMfa(one.context, 'application');
    expect((await login(other)).body).toHaveProperty('accessToken');
    expect((await login(sibling)).body).toHaveProperty('accessToken');
  });

  it('starts one session for one challenge', async () => {
    const client = await createEnrolled();
    const { challengeToken } = (await login(client)).body.mfa;
    const body = { challengeToken, totpCode: codeFor(client.secret) };
    const results = await Promise.all([
      challenge(client.context, 'verify', body),
      challenge(client.context, 'verify', body),
    ]);
    expect(statusesOf(results)).toEqual([200, 401]);
    const { accessToken, sessionId } = results.find(({ status }) => status === 200).body;
    expect((await api.withToken(accessToken).get(`${pathOf(client.context)}/me`)).status).toBe(200);
    expect(await api.db.endUserSession.findUnique({ where: { id: sessionId } })).toMatchObject({
      type: 'DIRECT',
      authenticationMethods: ['pwd', 'otp', 'mfa'],
      mfaSource: 'IDENTITYHUB',
    });
  });

  it('knows a challenge only in the application where it began', async () => {
    const client = await createEnrolled();
    const [sibling, stranger] = await Promise.all([
      createClient(api, { organization: client.organization, endUser: client.endUser }),
      createClient(api),
    ]);
    const { challengeToken } = (await login(client)).body.mfa;
    const body = { challengeToken, totpCode: codeFor(client.secret) };
    for (const { context } of [sibling, stranger]) {
      expect((await challenge(context, 'verify', body)).status).toBe(401);
    }
    // Nor does the sign-in of administrators know it.
    expect((await api.asStranger().post('/auth/mfa/challenge/verify', body)).status).toBe(401);
    expect((await challenge(client.context, 'verify', body)).status).toBe(200);
  });

  it('ends a waiting sign-in when the end user is suspended, also if only briefly', async () => {
    const client = await createEnrolled();
    const { challengeToken } = (await login(client)).body.mfa;
    const { organizationId } = client.context;
    await api.store.endUserSessions.revokeForEndUser({
      organizationId,
      endUserId: client.endUser.id,
      reason: 'ACCOUNT_SUSPENDED',
    });
    const res = await challenge(client.context, 'verify', {
      challengeToken,
      totpCode: codeFor(client.secret),
    });
    expect(res.status).toBe(401);
  });
});

describe('signing in on the page of IdentityHub', () => {
  it('asks for the code before anything else, and tells the client what was used', async () => {
    const client = await createEnrolled();
    const browser = createBrowser(api.app);
    const { id, res } = await client.signIn(browser, { scope: 'openid' });
    expect(res.body).toMatchObject({ step: 'SECOND_FACTOR', isEnrollment: false });
    expect(res.headers['set-cookie'] ?? []).toEqual([]);
    // Loading the page again changes nothing, and nothing can be approved yet.
    expect((await browser.interact(id)).body.step).toBe('SECOND_FACTOR');
    const early = await browser.interact(id, 'approve', {
      endUserId: client.endUser.id,
      scopes: ['openid'],
    });
    expect(early.status).toBe(409);

    const wrong = await browser.interact(id, 'mfa', { totpCode: wrongCodeFor(client.secret) });
    expect([wrong.status, wrong.body.error.code]).toEqual([401, 'INVALID_MFA_CODE']);
    const next = await browser.interact(id, 'mfa', { totpCode: codeFor(client.secret) });
    expect(next.body.step).toBe('CONSENT');
    const done = await browser.interact(id, 'approve', {
      endUserId: client.endUser.id,
      scopes: next.body.scopes.map(({ key }) => key),
    });
    const code = new URL(done.body.redirectTo).searchParams.get('code');
    const { body: tokens } = await client.exchange(code);
    const claims = await validateIdToken(api, client, tokens.id_token);
    expect(claims.amr).toEqual(['pwd', 'otp', 'mfa']);
    // Refreshing does not forget it, and does not make it look newer.
    const refreshed = await client.refresh(tokens.refresh_token);
    const again = await validateIdToken(api, client, refreshed.body.id_token);
    expect(again).toMatchObject({ amr: claims.amr, auth_time: claims.auth_time });
  });

  it('leads through the setup, and shows the recovery codes once', async () => {
    const client = await createClient(api);
    await requireMfa(client.context);
    const browser = createBrowser(api.app);
    const { id, res } = await client.signIn(browser);
    expect(res.body).toMatchObject({ step: 'SECOND_FACTOR', isEnrollment: true });
    const { body } = await browser.interact(id, 'mfa-setup');
    const done = await browser.interact(id, 'mfa-setup/verify', {
      totpCode: setupCodeFor(body.secret),
    });
    expect(done.body).toMatchObject({ step: 'RECOVERY_CODES' });
    expect(done.body.recoveryCodes).toHaveLength(10);
    expect((await browser.interact(id)).body).not.toHaveProperty('recoveryCodes');
    expect((await browser.interact(id, 'continue')).body.step).toBe('CONSENT');
  });

  it('gives the client no code before the recovery codes were seen', async () => {
    const client = await createClient(api);
    // Consent was given before, so nothing else would hold the answer back.
    await client.getTokens();
    await requireMfa(client.context);
    const browser = createBrowser(api.app);
    const { id } = await client.signIn(browser);
    const early = await browser.interact(id, 'continue');
    expect(early.body.step).toBe('SIGN_IN');
    const { secret } = (await browser.interact(id, 'mfa-setup')).body;
    const shown = await browser.interact(id, 'mfa-setup/verify', {
      totpCode: setupCodeFor(secret),
    });
    expect(shown.body).not.toHaveProperty('redirectTo');
    const { redirectTo } = (await browser.interact(id, 'continue')).body;
    const code = new URL(redirectTo).searchParams.get('code');
    expect((await client.exchange(code)).status).toBe(200);
  });

  it('cannot be continued in another browser', async () => {
    const client = await createEnrolled();
    const { id } = await client.signIn(createBrowser(api.app));
    const other = createBrowser(api.app);
    const res = await other.interact(id, 'mfa', { totpCode: codeFor(client.secret) });
    expect(res.status).toBe(404);
  });

  it('asks someone who signed in before it was required', async () => {
    const client = await createClient(api);
    const browser = createBrowser(api.app);
    await client.getTokens(browser);
    const silent = () => browser.authorize(client.parameters({ prompt: 'none' }));
    expect((await silent()).headers.location).toContain('code=');
    await requireMfa(client.context);
    expect((await silent()).headers.location).toContain('error=login_required');
    const id = interactionIdOf(await browser.authorize(client.parameters()));
    expect((await browser.interact(id)).body.step).toBe('SIGN_IN');
  });
});

describe('single sign-on when a second factor is required', () => {
  const setUp = async (trust) => {
    const sso = await createSsoClient(api, { idp });
    await sso.link();
    await requireMfa(sso.client.context);
    if (trust) await api.db.ssoConnection.update({ where: { id: sso.connection.id }, data: trust });
    return sso;
  };

  it.each([
    ['says nothing', undefined, {}],
    ['claims it, without being trusted', undefined, { amr: ['pwd', 'mfa'], acr: 'high' }],
    ['uses a method that is not on the list', { trustedMfaMethods: ['hwk'] }, { amr: ['sms'] }],
    ['uses a class that is not on the list', { trustedMfaContexts: ['high'] }, { acr: 'low' }],
  ])('asks here when the provider %s', async (_name, trust, claims) => {
    const sso = await setUp(trust);
    const { step } = await sso.signInToStep({}, { claims });
    expect(step).toMatchObject({ step: 'SECOND_FACTOR', isEnrollment: true });
    expect(await sessionsOf(sso.client)).toBe(0);
  });

  it.each([
    ['method', { trustedMfaMethods: ['mfa'] }, { amr: ['pwd', 'mfa'] }],
    ['context class', { trustedMfaContexts: ['high'] }, { amr: ['pwd'], acr: 'high' }],
  ])('accepts a trusted %s of the provider', async (_name, trust, claims) => {
    const sso = await setUp(trust);
    const { tokens } = await sso.getTokens({}, { claims });
    expect((await validateIdToken(api, sso.client, tokens.id_token)).amr).toEqual(['pwd', 'mfa']);
    const sessions = await api.db.endUserSession.findMany({
      where: { endUserId: sso.client.endUser.id },
    });
    expect(sessions.map(({ mfaSource }) => mfaSource)).toEqual([
      'IDENTITY_PROVIDER',
      'IDENTITY_PROVIDER',
    ]);
  });

  it('goes on to the client after the code', async () => {
    const sso = await setUp();
    const { browser, id } = await sso.signInToStep(
      { parameters: { prompt: 'login' } },
      {
        claims: { auth_time: Math.floor(Date.now() / 1000) },
      },
    );
    const { body } = await browser.interact(id, 'mfa-setup');
    await browser.interact(id, 'mfa-setup/verify', { totpCode: setupCodeFor(body.secret) });
    const next = await browser.interact(id, 'continue');
    expect(next.body.step).toBe('CONSENT');
    const session = await api.db.endUserSession.findFirst({
      where: { endUserId: sso.client.endUser.id },
    });
    expect(session).toMatchObject({
      ssoConnectionId: sso.connection.id,
      authenticationMethods: ['otp', 'mfa'],
      mfaSource: 'IDENTITYHUB',
    });
  });

  it('does not let a password through that is no longer accepted', async () => {
    const sso = await setUp();
    const { challengeToken } = (await login(sso.client)).body.mfa;
    const policy = await sso.admin.patch(`${sso.path}/sso-policy`, { enforcement: 'REQUIRED' });
    expect(policy.status).toBe(200);
    const res = await challenge(sso.client.context, 'setup', { challengeToken });
    expect([res.status, res.body.error.code]).toEqual([401, 'INVALID_MFA_CHALLENGE']);
  });

  it('does not go on when the connection was disabled meanwhile', async () => {
    const sso = await setUp();
    const { browser, id } = await sso.signInToStep();
    expect((await sso.admin.post(`${sso.connectionPath}/disable`)).status).toBe(200);
    const res = await browser.interact(id, 'mfa-setup');
    expect([res.status, res.body.error.code]).toEqual([401, 'INVALID_MFA_CHALLENGE']);
    expect(await sessionsOf(sso.client)).toBe(0);
  });

  it('checks the rule and the connection again itself, not only by ending challenges', async () => {
    const sso = await setUp();
    const { challengeToken } = (await login(sso.client)).body.mfa;
    const { browser, id } = await sso.signInToStep();
    // Directly, because the API would also delete both challenges.
    const { organizationId } = sso;
    await api.db.ssoPolicy.update({ where: { organizationId }, data: { enforcement: 'REQUIRED' } });
    const byPassword = await challenge(sso.client.context, 'setup', { challengeToken });
    expect(byPassword.status).toBe(401);
    expect((await browser.interact(id, 'mfa-setup')).status).toBe(201);
    await api.db.ssoConnection.update({
      where: { id: sso.connection.id },
      data: { status: 'DISABLED' },
    });
    expect((await browser.interact(id, 'mfa-setup')).status).toBe(401);
  });

  it('never tells a client about a second factor that it does not trust', async () => {
    const sso = await createSsoClient(api, { idp });
    await sso.link();
    const { tokens } = await sso.getTokens({}, { claims: { amr: ['pwd', 'mfa'] } });
    expect((await validateIdToken(api, sso.client, tokens.id_token)).amr).toEqual(['pwd']);
  });
});
