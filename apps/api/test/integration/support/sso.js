import { randomUUID } from 'node:crypto';
import { createOidcIdp } from '../../support/oidc-idp.js';
import { createSamlIdp } from '../../support/saml-idp.js';
import { createBrowser, createClient, interactionIdOf } from './oauth.js';

/**
 * An organization with an OAuth client, and an active connection to a provider,
 * which is the default. Everything about the connection goes through the API.
 *
 * `signIn` goes the whole way from the client to the provider and back. Its last
 * response is where the browser is sent then.
 */
export async function createSsoClient(
  api,
  {
    protocol = 'OIDC',
    idp: givenIdp,
    connection: overrides,
    isDefault = true,
    ...clientOptions
  } = {},
) {
  const organization = await api.createOrganization({ name: 'Corp' });
  const { id: organizationId, path, owner } = organization;
  const admin = api.as(owner);
  const client = await createClient(api, {
    organization: { id: organizationId },
    oidcScopes: ['openid', 'profile', 'email'],
    ...clientOptions,
  });
  const idp = givenIdp ?? (protocol === 'OIDC' ? await createOidcIdp() : createSamlIdp());

  const { oidc, saml, ...common } = overrides ?? {};
  const created = await admin.post(`${path}/sso-connections`, {
    name: `Corp ${randomUUID()}`,
    ...common,
    ...(protocol === 'OIDC'
      ? {
          oidc: {
            issuer: idp.issuer,
            clientId: idp.clientId,
            clientSecret: idp.clientSecret,
            ...oidc,
          },
        }
      : { saml: { metadataXml: idp.metadata(), ...saml } }),
  });
  if (created.status !== 201) throw new Error(`Setup failed: ${created.text}`);
  const connection = created.body;
  const connectionPath = `${path}/sso-connections/${connection.id}`;
  const activated = await admin.post(`${connectionPath}/activate`);
  if (activated.status !== 200) throw new Error(`Setup failed: ${activated.text}`);
  if (isDefault) {
    const res = await admin.patch(`${path}/sso-policy`, { defaultConnectionId: connection.id });
    if (res.status !== 200) throw new Error(`Setup failed: ${res.text}`);
  }

  const sso = {
    organization,
    organizationId,
    admin,
    path,
    client,
    idp,
    connection,
    connectionPath,
    close: () => idp.close?.(),

    /** Links the end user of the client, as an administrator does. */
    async link(subject = 'subject-1', endUserId = client.endUser.id) {
      const res = await admin.post(`${path}/end-users/${endUserId}/identities`, {
        ssoConnectionId: connection.id,
        providerSubject: subject,
      });
      if (res.status !== 201) throw new Error(`Setup failed: ${res.text}`);
      return res.body;
    },

    /** Up to the provider. */
    async begin({ browser = createBrowser(api.app), parameters, email } = {}) {
      const id = interactionIdOf(
        await browser.authorize(client.parameters({ scope: 'openid orders:read', ...parameters })),
      );
      const res = await browser.interact(id, 'sso', email ? { email } : {});
      if (res.status !== 200) throw Object.assign(new Error(`Not started: ${res.text}`), { res });
      return { browser, id, url: res.body.redirectTo };
    },

    /** Comes back from the provider with an answer, whose parts can be changed. */
    async finish({ browser, url }, { claims, callback, ...answer } = {}) {
      if (protocol === 'OIDC') {
        idp.next = answer;
        return browser.visit(idp.signIn(url, claims, callback));
      }
      const { acsUrl, audience, requestId, relayState } = idp.readRequest(url);
      const { postTo = acsUrl, relayState: state = relayState, ...response } = answer;
      const SAMLResponse = idp.respond({ acsUrl, audience, requestId, ...response });
      const res = await browser.postFromElsewhere(postTo, { SAMLResponse, RelayState: state });
      return res.status === 303 ? browser.visit(res.headers.location) : res;
    },

    async signIn(options, answer) {
      const started = await sso.begin(options);
      return { ...started, res: await sso.finish(started, answer) };
    },

    /** The step that the sign-in page shows after a sign-in. */
    async signInToStep(options, answer) {
      const { browser, id, res } = await sso.signIn(options, answer);
      return { browser, id, res, step: (await browser.interact(id)).body };
    },

    /** The whole way to tokens for the client, with consent. */
    async getTokens(options, answer) {
      const { browser, id, step } = await sso.signInToStep(options, answer);
      if (step.step !== 'CONSENT') throw new Error(`No consent: ${JSON.stringify(step)}`);
      const { body } = await browser.interact(id, 'approve', {
        endUserId: step.account.id,
        scopes: step.scopes.map(({ key }) => key),
      });
      const code = new URL(body.redirectTo).searchParams.get('code');
      const res = await client.exchange(code);
      if (res.status !== 200) throw new Error(`No tokens: ${res.text}`);
      return { browser, tokens: res.body, endUserId: step.account.id };
    },

    /** Adds a domain that is verified, and leads to a connection. */
    async addDomain(domain, ssoConnectionId = connection.id) {
      const { body } = await admin.post(`${path}/domains`, { domain });
      api.dns.set(body.verificationRecord.name, [[body.verificationRecord.value]]);
      const res = await admin.post(`${path}/domains/${body.id}/verify`);
      if (res.status !== 200) throw new Error(`Setup failed: ${res.text}`);
      if (ssoConnectionId) await admin.patch(`${path}/domains/${body.id}`, { ssoConnectionId });
      return body.id;
    },

    /** The reasons of refused sign-ins, from the audit log. */
    async failures() {
      const events = await api.db.auditEvent.findMany({
        where: { organizationId, eventType: 'sso.login_failed' },
        orderBy: { id: 'asc' },
      });
      return events.map(({ metadata }) => metadata.reason);
    },
  };
  return sso;
}
