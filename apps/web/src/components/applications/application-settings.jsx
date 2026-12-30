'use client';

import { useState } from 'react';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { RequirementForm } from '@/components/security/requirement-form';
import { Button, TextLink } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { CheckboxField, FieldGroup, SelectField, TextField } from '@/components/ui/field';
import { Panel } from '@/components/ui/panel';
import { Problem, problemOf } from '@/components/ui/problem';
import { Loaded } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';
import { AUTH_METHODS, isPublicType, OIDC_SCOPES, toLines } from './application-types';
import { useApplication } from './application-frame';
import { RedirectUrisField } from './redirect-uris-field';

const FIELDS = ['redirectUris', 'grantTypes', 'tokenEndpointAuthMethod', 'oidcScopes'];

export function ApplicationSettings() {
  const { can } = useOrganization();
  return (
    <>
      <OAuthForm isReadOnly={!can('applications:manage-oauth')} />
      {can('mfa-policy:read') && <SecondFactor />}
      {can('applications:update') && <NameForm />}
      {can('applications:disable') && <Availability />}
    </>
  );
}

function OAuthForm({ isReadOnly }) {
  const { api } = useOrganization();
  const { application, setApplication } = useApplication();
  const toast = useToast();
  const isPublic = isPublicType(application.applicationType);
  const { run, isPending, problem } = useAction(async (form) => {
    setApplication(
      await api.applications.updateOAuth(application.id, {
        redirectUris: toLines(form.get('redirectUris')),
        grantTypes: form.has('staysSignedIn')
          ? ['AUTHORIZATION_CODE', 'REFRESH_TOKEN']
          : ['AUTHORIZATION_CODE'],
        oidcScopes: form.getAll('oidcScopes'),
        ...(!isPublic && { tokenEndpointAuthMethod: form.get('tokenEndpointAuthMethod') }),
      }),
    );
    toast('Client configuration saved');
  });

  return (
    <Panel title="Sign-in" description="How this application uses OAuth 2.0 and OpenID Connect.">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          run(new FormData(event.currentTarget));
        }}
      >
        <fieldset disabled={isReadOnly} className="max-w-xl space-y-6">
          <legend className="sr-only">Client configuration</legend>
          <Problem problem={problem} fields={FIELDS} />
          <RedirectUrisField
            applicationType={application.applicationType}
            problem={problem}
            defaultValue={application.redirectUris.join('\n')}
          />
          <FieldGroup
            label="OpenID Connect"
            hint="What the application may ask for."
            error={problemOf(problem, 'oidcScopes')}
          >
            {OIDC_SCOPES.map(({ value, label, hint }) => (
              <CheckboxField
                key={value}
                name="oidcScopes"
                value={value}
                label={label}
                hint={hint}
                defaultChecked={application.oidcScopes.includes(value)}
              />
            ))}
          </FieldGroup>
          <CheckboxField
            name="staysSignedIn"
            label="Keep people signed in"
            hint="Issues refresh tokens, so that the application can get new access tokens by itself."
            defaultChecked={application.grantTypes.includes('REFRESH_TOKEN')}
          />
          {!isPublic && (
            <SelectField
              label="Proves who it is with"
              name="tokenEndpointAuthMethod"
              defaultValue={application.tokenEndpointAuthMethod}
              options={['CLIENT_SECRET_BASIC', 'CLIENT_SECRET_POST'].map((value) => ({
                value,
                label: AUTH_METHODS[value],
              }))}
              error={problemOf(problem, 'tokenEndpointAuthMethod')}
            />
          )}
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

function SecondFactor() {
  const { api, can } = useOrganization();
  const { application } = useApplication();
  const toast = useToast();
  const policy = useQuery(`mfa ${application.id}`, (signal) =>
    api.applications.getMfaPolicy(application.id, { signal }),
  );
  return (
    <Panel
      title="Second factor"
      description="Whether people need a code from an authenticator app to sign in to this application."
    >
      <Loaded query={policy} lines={3}>
        {({ endUsers, effective, updatedAt }) => (
          <>
            {effective.requirement === 'REQUIRED' && endUsers.requirement === 'OPTIONAL' && (
              <p className="bg-amber-wash mb-5 max-w-xl rounded-md px-3 py-2.5 text-sm">
                Your organization requires it for all applications, so it is required here too. See{' '}
                <TextLink href="/dashboard/security/mfa">Second factor</TextLink>.
              </p>
            )}
            <RequirementForm
              key={updatedAt}
              groups={[
                {
                  name: 'endUsers',
                  label: 'End users of this application',
                  value: endUsers,
                  options: [
                    { value: 'OPTIONAL', label: 'Their choice' },
                    { value: 'REQUIRED', label: 'Required' },
                  ],
                },
              ]}
              isReadOnly={!can('mfa-policy:update')}
              onSave={async (body) => {
                policy.setData(await api.applications.setMfaPolicy(application.id, body));
                toast('Second factor saved');
              }}
            />
          </>
        )}
      </Loaded>
    </Panel>
  );
}

function NameForm() {
  const { api, can } = useOrganization();
  const { application, setApplication } = useApplication();
  const toast = useToast();
  const { run, isPending, problem } = useAction(async (form) => {
    setApplication(await api.applications.rename(application.id, form.get('name').trim()));
    toast('Application renamed');
  });
  return (
    <Panel
      title="Name"
      description={
        <>
          Renaming needs an active policy that allows <code>applications:update</code>, whatever
          someone’s role is.{' '}
          {can('policies:read') && (
            <TextLink href="/dashboard/security/policies">Open the policies</TextLink>
          )}
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          run(new FormData(event.currentTarget));
        }}
        className="max-w-xl space-y-5"
      >
        <Problem problem={problem} fields={['name']} />
        <TextField
          label="Name"
          name="name"
          required
          maxLength={200}
          defaultValue={application.name}
          hint="People see it when they sign in."
          error={problemOf(problem, 'name')}
        />
        <Button type="submit" isPending={isPending}>
          Rename application
        </Button>
      </form>
    </Panel>
  );
}

function Availability() {
  const { api } = useOrganization();
  const { application, setApplication } = useApplication();
  const toast = useToast();
  const [isOpen, setIsOpen] = useState(false);
  const isActive = application.status === 'ACTIVE';
  const verb = isActive ? 'Disable' : 'Enable';
  return (
    <Panel
      title={`${verb} this application`}
      description={
        isActive
          ? 'Nobody can sign in to it while it is disabled. Its settings stay, and you can enable it again.'
          : 'People can sign in to it again. Sessions that ended when it was disabled do not come back.'
      }
      actions={
        <Button variant={isActive ? 'danger' : 'primary'} onClick={() => setIsOpen(true)}>
          {verb} application
        </Button>
      }
      isFlush
    >
      <ConfirmDialog
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        isDestructive={isActive}
        title={`${verb} ${application.name}?`}
        confirmLabel={`${verb} application`}
        onConfirm={async () => {
          const { disable, enable } = api.applications;
          setApplication(await (isActive ? disable : enable)(application.id));
          toast(isActive ? 'Application disabled' : 'Application enabled');
        }}
      >
        {isActive
          ? 'Everyone who is signed in to it is signed out, and nobody can sign in until you enable it.'
          : 'People can sign in to it again at once.'}
      </ConfirmDialog>
    </Panel>
  );
}
