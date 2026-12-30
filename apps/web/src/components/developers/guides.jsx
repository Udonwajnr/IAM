'use client';

import { TextLink } from '@/components/ui/button';
import { CodeBlock } from '@/components/ui/copy';
import { API_URL } from '@/lib/api';
import {
  getApiExample,
  getIntrospectionExample,
  getRegisterExample,
  getSignInExample,
} from './examples';

const Section = ({ title, children }) => (
  <section className="space-y-3">
    <h2 className="text-lg font-semibold [font-stretch:108%]">{title}</h2>
    {children}
  </section>
);
const Steps = ({ children }) => <ol className="list-decimal space-y-2 pl-5">{children}</ol>;
const Points = ({ children }) => <ul className="list-disc space-y-2 pl-5">{children}</ul>;
const Code = ({ children }) => (
  <code className="font-mono text-[0.875em] [overflow-wrap:anywhere]">{children}</code>
);

function Quickstart({ issuer }) {
  return (
    <>
      <Section title="Register your application">
        <Steps>
          <li>
            <TextLink href="/dashboard/applications/new">Create an application</TextLink>. Choose
            “Web application” when it has a server.
          </li>
          <li>
            Give it a redirect URI, for example <Code>http://localhost:8080/callback</Code>. It is
            compared exactly.
          </li>
          <li>Switch on OpenID Connect with the scopes openid, profile and email.</li>
          <li>Save the client secret. It is shown once.</li>
        </Steps>
      </Section>
      <Section title="Sign people in">
        <p>
          This uses <Code>openid-client</Code> for Node.js. Any certified OpenID Connect library
          works the same way: it needs the issuer, the client ID and the secret.
        </p>
        <CodeBlock code="npm install openid-client" label="command" />
        <CodeBlock code={getSignInExample(issuer)} label="sign-in example" />
      </Section>
      <Section title="Try it">
        <p>
          End users register themselves, so register one for testing. The application ID is on the
          page of your application, and the organization ID in the{' '}
          <TextLink href="/dashboard/organization">organization settings</TextLink>.
        </p>
        <CodeBlock code={getRegisterExample(API_URL)} label="registration example" />
        <p>
          Then open your application and sign in as them. Your own account does not work there:
          members manage IdentityHub, and end users sign in to applications.
        </p>
        <p>
          If something is refused,{' '}
          <TextLink href="/dashboard/developers/activity">API activity</TextLink> says why.
        </p>
      </Section>
    </>
  );
}

function OAuthGuide({ issuer }) {
  return (
    <>
      <Section title="What is supported">
        <Points>
          <li>
            The authorization code flow with PKCE (<Code>S256</Code>), for every kind of
            application, and refresh tokens.
          </li>
          <li>
            Not the implicit and password flows, which are unsafe. The client credentials flow does
            not exist yet, so one service cannot get a token for itself.
          </li>
        </Points>
      </Section>
      <Section title="Three tokens, three uses">
        <Points>
          <li>
            The <strong>ID token</strong> tells your application who signed in. Check it once, then
            keep a session of your own. Never send it to an API.
          </li>
          <li>
            The <strong>access token</strong> is for the API of your application. It is short-lived.
          </li>
          <li>
            The <strong>refresh token</strong> gets new ones, and works once. Store the new one
            every time. Using an old one again ends the session.
          </li>
        </Points>
      </Section>
      <Section title="Check access tokens in your API">
        <p>
          Reading a token is not checking it. Verify the signature, type, issuer and audience, then
          whether the scope covers the request and the person may make it.
        </p>
        <CodeBlock code={getApiExample(issuer)} label="access token example" />
        <p>
          A token checked like this works until it expires, even when its session was revoked. When
          that is too long, ask IdentityHub each time:
        </p>
        <CodeBlock code={getIntrospectionExample(issuer)} label="introspection example" />
      </Section>
      <Section title="Scopes">
        <p>
          Besides openid, profile and email, each application can define{' '}
          <TextLink href="/dashboard/developers/scopes">scopes of its own</TextLink>. A scope limits
          what the application may do for someone. It never gives the person more than their roles
          do.
        </p>
      </Section>
    </>
  );
}

function SingleSignOn() {
  return (
    <>
      <Section title="Connect an identity provider">
        <Steps>
          <li>
            <TextLink href="/dashboard/security/sso">Create a connection</TextLink>. Take OpenID
            Connect when the provider offers both.
          </li>
          <li>
            Register IdentityHub at the provider, with the redirect URI (or, for SAML, the entity ID
            and reply address) shown on the page of the connection.
          </li>
          <li>
            Enter what the provider gives you: issuer, client ID and secret for OpenID Connect, or
            its metadata for SAML.
          </li>
          <li>Test the connection, then activate it.</li>
          <li>Sign in once yourself before you tell anyone about it.</li>
        </Steps>
      </Section>
      <Section title="The issuer of common providers">
        <dl className="space-y-3">
          <div>
            <dt className="font-medium">Microsoft Entra ID</dt>
            <dd>
              <Code>https://login.microsoftonline.com/&lt;tenant ID&gt;/v2.0</Code>. The shared
              address with “common” is refused.
            </dd>
          </div>
          <div>
            <dt className="font-medium">Okta</dt>
            <dd>
              <Code>https://&lt;company&gt;.okta.com</Code>, or that of a custom authorization
              server.
            </dd>
          </div>
          <div>
            <dt className="font-medium">Google Workspace</dt>
            <dd>
              <Code>https://accounts.google.com</Code>. Use an internal application there. Otherwise
              anyone with a Google account can sign in.
            </dd>
          </div>
        </dl>
        <p className="text-ink-soft">
          These follow the documentation of the providers. IdentityHub has not been tested with them
          yet.
        </p>
      </Section>
      <Section title="Send people there by their email address">
        <Steps>
          <li>
            <TextLink href="/dashboard/security/domains">Add your domain</TextLink> and prove with a
            DNS record that it is yours.
          </li>
          <li>Choose the connection for it.</li>
          <li>
            If you want, require single sign-on. Passwords then no longer work for your
            applications.
          </li>
        </Steps>
      </Section>
      <Section title="Accounts">
        <p>
          People are recognized by the permanent identifier of the provider, never by email address.
          If someone already has an end user account with the same address, the two are not joined
          automatically.
        </p>
      </Section>
    </>
  );
}

function ManagementApi() {
  return (
    <>
      <Section title="Reference">
        <p>
          Every endpoint, with its parameters, answers and errors, is in the{' '}
          <TextLink href={`${API_URL}/api/docs`}>API reference</TextLink>. The same as a file for
          tools and code generators:{' '}
          <TextLink href={`${API_URL}/api/openapi.json`}>OpenAPI</TextLink>.
        </p>
      </Section>
      <Section title="Calling it">
        <p>
          The management API is what this dashboard uses. It accepts the access token of a member,
          for 15 minutes at a time. There are no API keys for it yet, so it is not meant for
          automation that runs without a person.
        </p>
        <CodeBlock
          code={`curl ${API_URL}/api/v1/organizations \\\n  -H "Authorization: Bearer $ACCESS_TOKEN"`}
          label="request example"
        />
      </Section>
      <Section title="Conventions">
        <Points>
          <li>
            Lists have <Code>data</Code> and <Code>nextCursor</Code>. Send that as{' '}
            <Code>cursor</Code> for the next page. It is null on the last one.
          </li>
          <li>
            Errors have a <Code>code</Code> to decide on, a <Code>message</Code> for people and a{' '}
            <Code>requestId</Code>, which the audit log knows too.
          </li>
          <li>
            Sensitive changes answer <Code>STEP_UP_REQUIRED</Code> until the person has proved again
            who they are.
          </li>
          <li>A record of another organization does not exist, as far as the API tells.</li>
        </Points>
      </Section>
    </>
  );
}

export const GUIDES = {
  quickstart: {
    title: 'Quickstart',
    description: 'From nothing to a first sign-in with a Node.js application.',
    Content: Quickstart,
  },
  oauth: {
    title: 'OAuth and OpenID Connect',
    description: 'Which token is for what, and how your API checks them.',
    Content: OAuthGuide,
  },
  'single-sign-on': {
    title: 'Single sign-on',
    description: 'Let people sign in with Entra ID, Okta, Google Workspace or another provider.',
    Content: SingleSignOn,
  },
  api: {
    title: 'Management API',
    description: 'The reference, and what all endpoints have in common.',
    Content: ManagementApi,
  },
};
