'use client';

import { useOrganization } from '@/components/dashboard/organization-provider';
import { Button } from '@/components/ui/button';
import {
  CheckboxField,
  FieldGroup,
  SelectField,
  TextAreaField,
  TextField,
} from '@/components/ui/field';
import { Panel } from '@/components/ui/panel';
import { Problem, problemOf } from '@/components/ui/problem';
import { Time } from '@/components/ui/time';
import { useAction } from '@/hooks/use-action';
import { ATTRIBUTES, CLIENT_AUTH_METHODS, PROVIDER_TYPES } from './sso-options';

const toList = (text) => text.split(/[\s,]+/).filter(Boolean);
/** Leaves out what is empty. The API keeps what is not sent. */
const filled = (values) => Object.fromEntries(Object.entries(values).filter(([, value]) => value));

function readOidc(form) {
  return {
    ...filled({
      issuer: form.get('oidc.issuer').trim(),
      clientId: form.get('oidc.clientId').trim(),
      // Empty means unchanged: the current one is never shown.
      clientSecret: form.get('oidc.clientSecret'),
    }),
    clientAuthMethod: form.get('oidc.clientAuthMethod'),
    scopes: toList(form.get('oidc.scopes')),
    usesUserInfo: form.has('oidc.usesUserInfo'),
    trustedMfaMethods: toList(form.get('oidc.trustedMfaMethods')),
    trustedMfaContexts: toList(form.get('oidc.trustedMfaContexts')),
  };
}

const PEM = /-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g;

function readSaml(form) {
  const metadataXml = form.get('saml.metadataXml').trim();
  const certificates = form.get('saml.signingCertificates').trim();
  const manual = {
    ...filled({ issuer: form.get('saml.issuer').trim(), ssoUrl: form.get('saml.ssoUrl').trim() }),
    ...(certificates && { signingCertificates: certificates.match(PEM) ?? [certificates] }),
  };
  return {
    // The document sets the three others.
    ...(metadataXml ? { metadataXml } : manual),
    subjectAttribute: form.get('saml.subjectAttribute').trim() || null,
    trustedMfaContexts: toList(form.get('saml.trustedMfaContexts')),
  };
}

function toBody(form, isOidc) {
  const attributeMapping = Object.fromEntries(
    ATTRIBUTES.map(({ field }) => [field, form.get(`attributeMapping.${field}`).trim()]).filter(
      ([, source]) => source,
    ),
  );
  return {
    name: form.get('name').trim(),
    providerType: form.get('providerType'),
    createsEndUsers: form.has('createsEndUsers'),
    updatesProfiles: form.has('updatesProfiles'),
    attributeMapping,
    ...(isOidc ? { oidc: readOidc(form) } : { saml: readSaml(form) }),
  };
}

export function SsoConnectionForm({ connection, isReadOnly, onSaved }) {
  const { api } = useOrganization();
  const isOidc = connection.protocol === 'OIDC';
  const { run, isPending, problem } = useAction(async (form) => {
    onSaved(await api.ssoConnections.update(connection.id, toBody(form, isOidc)));
  });
  return (
    <Panel title="Settings">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          run(new FormData(event.currentTarget));
        }}
      >
        <fieldset disabled={isReadOnly} className="max-w-xl space-y-6">
          <legend className="sr-only">Settings of the connection</legend>
          <TextField
            label="Name"
            name="name"
            required
            maxLength={100}
            defaultValue={connection.name}
            error={problemOf(problem, 'name')}
          />
          <SelectField
            label="Identity provider"
            name="providerType"
            defaultValue={connection.providerType}
            options={Object.entries(PROVIDER_TYPES).map(([value, label]) => ({ value, label }))}
            hint="For information only."
          />
          {isOidc ? (
            <OidcFields oidc={connection.oidc} problem={problem} />
          ) : (
            <SamlFields saml={connection.saml} problem={problem} />
          )}
          <FieldGroup label="Accounts">
            <CheckboxField
              name="createsEndUsers"
              defaultChecked={connection.createsEndUsers}
              label="Create an end user at the first sign-in"
              hint="Otherwise only people who already have an account linked to this provider can sign in."
            />
            <CheckboxField
              name="updatesProfiles"
              defaultChecked={connection.updatesProfiles}
              label="Update names and picture at each sign-in"
              hint="Never the email address."
            />
          </FieldGroup>
          <details className="border-line rounded-md border px-4 py-3">
            <summary className="cursor-pointer text-sm font-medium">
              Names of the {isOidc ? 'claims' : 'attributes'}
            </summary>
            <p className="text-ink-soft mt-2 text-[0.8125rem]">
              Which one fills which field. Left empty, the name in gray is used. Groups and roles
              are never taken over.
            </p>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              {ATTRIBUTES.map(({ field, label, source }) => (
                <TextField
                  key={field}
                  label={label}
                  name={`attributeMapping.${field}`}
                  placeholder={source}
                  maxLength={255}
                  defaultValue={connection.attributeMapping[field] ?? ''}
                  error={problemOf(problem, `attributeMapping.${field}`)}
                />
              ))}
            </div>
          </details>
          <Problem problem={problem} fields={['name', 'attributeMapping', 'oidc.', 'saml.']} />
          {!isReadOnly && (
            <Button type="submit" variant="primary" isPending={isPending}>
              Save changes
            </Button>
          )}
        </fieldset>
      </form>
    </Panel>
  );
}

const MFA_HINT =
  'Only list what this provider sends after a second factor and never otherwise. People are then not asked for another one here.';

function OidcFields({ oidc, problem }) {
  return (
    <>
      <TextField
        label="Issuer"
        name="oidc.issuer"
        type="url"
        maxLength={1024}
        placeholder="https://login.example.com"
        defaultValue={oidc.issuer ?? ''}
        hint="Exactly as the provider writes it. Its other addresses and its keys are read from there."
        error={problemOf(problem, 'oidc.issuer')}
      />
      <TextField
        label="Client ID"
        name="oidc.clientId"
        maxLength={255}
        defaultValue={oidc.clientId ?? ''}
        error={problemOf(problem, 'oidc.clientId')}
      />
      <TextField
        label={oidc.hasClientSecret ? 'New client secret' : 'Client secret'}
        name="oidc.clientSecret"
        type="password"
        autoComplete="new-password"
        maxLength={1000}
        isOptional={oidc.hasClientSecret}
        hint={
          oidc.hasClientSecret ? (
            <>
              One is stored since <Time value={oidc.clientSecretUpdatedAt} />, encrypted. It cannot
              be shown. Leave this empty to keep it.
            </>
          ) : (
            'Stored encrypted, and never shown again.'
          )
        }
        error={problemOf(problem, 'oidc.clientSecret')}
      />
      <SelectField
        label="How IdentityHub proves who it is"
        name="oidc.clientAuthMethod"
        defaultValue={oidc.clientAuthMethod}
        options={CLIENT_AUTH_METHODS}
        error={problemOf(problem, 'oidc.clientAuthMethod')}
      />
      <TextField
        label="Scopes"
        name="oidc.scopes"
        required
        defaultValue={oidc.scopes.join(' ')}
        error={problemOf(problem, 'oidc.scopes')}
      />
      <CheckboxField
        name="oidc.usesUserInfo"
        defaultChecked={oidc.usesUserInfo}
        label="Also ask the UserInfo endpoint"
        hint="For providers that leave names or addresses out of the ID token."
      />
      <TextField
        label="Second factor by method (amr)"
        name="oidc.trustedMfaMethods"
        isOptional
        placeholder="mfa"
        defaultValue={oidc.trustedMfaMethods.join(' ')}
        hint={MFA_HINT}
        error={problemOf(problem, 'oidc.trustedMfaMethods')}
      />
      <TextField
        label="Second factor by context (acr)"
        name="oidc.trustedMfaContexts"
        isOptional
        defaultValue={oidc.trustedMfaContexts.join(' ')}
        error={problemOf(problem, 'oidc.trustedMfaContexts')}
      />
    </>
  );
}

function SamlFields({ saml, problem }) {
  return (
    <>
      <TextAreaField
        isCode
        label="Metadata of the provider"
        name="saml.metadataXml"
        isOptional
        rows={4}
        placeholder="<EntityDescriptor …"
        hint="The easiest way: paste the XML document of the provider. It fills in the next three, and what you type there is ignored."
        error={problemOf(problem, 'saml.metadataXml')}
      />
      <TextField
        label="Entity ID of the provider"
        name="saml.issuer"
        maxLength={1024}
        defaultValue={saml.issuer ?? ''}
        error={problemOf(problem, 'saml.issuer')}
      />
      <TextField
        label="Sign-on address"
        name="saml.ssoUrl"
        type="url"
        maxLength={2000}
        defaultValue={saml.ssoUrl ?? ''}
        hint="For HTTP-Redirect."
        error={problemOf(problem, 'saml.ssoUrl')}
      />
      {saml.signingCertificates.length > 0 && (
        <div className="text-sm">
          <p className="font-medium">Signing certificates in use</p>
          <ul className="mt-2 space-y-2">
            {saml.signingCertificates.map(({ fingerprint256, subject, validTo }) => (
              <li key={fingerprint256} className="border-line rounded-md border px-3 py-2">
                <span className="block [overflow-wrap:anywhere]">{subject}</span>
                <span className="text-ink-soft block font-mono text-[0.75rem] [overflow-wrap:anywhere]">
                  {fingerprint256}
                </span>
                <span className="text-ink-soft block text-[0.8125rem]">
                  Valid until <Time value={validTo} isExact />
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <TextAreaField
        isCode
        label={
          saml.signingCertificates.length > 0 ? 'Replace the certificates' : 'Signing certificates'
        }
        name="saml.signingCertificates"
        isOptional={saml.signingCertificates.length > 0}
        rows={4}
        placeholder="-----BEGIN CERTIFICATE-----"
        hint="PEM, one after another. Give the old and the new one while the provider changes its key."
        error={problemOf(problem, 'saml.signingCertificates')}
      />
      <TextField
        label="Attribute that identifies a person"
        name="saml.subjectAttribute"
        isOptional
        maxLength={255}
        defaultValue={saml.subjectAttribute ?? ''}
        hint="Must never change for a person. Left empty, the NameID is used, which must then be permanent."
        error={problemOf(problem, 'saml.subjectAttribute')}
      />
      <TextField
        label="Second factor by context"
        name="saml.trustedMfaContexts"
        isOptional
        defaultValue={saml.trustedMfaContexts.join(' ')}
        hint={MFA_HINT}
        error={problemOf(problem, 'saml.trustedMfaContexts')}
      />
    </>
  );
}
