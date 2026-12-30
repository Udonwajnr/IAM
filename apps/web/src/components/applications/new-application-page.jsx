'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { Button } from '@/components/ui/button';
import { CheckboxField, FieldGroup, SelectField, TextField } from '@/components/ui/field';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { Problem, problemOf } from '@/components/ui/problem';
import { useToast } from '@/components/ui/toast';
import { useAction } from '@/hooks/use-action';
import { APPLICATION_TYPES, OIDC_SCOPES, toLines } from './application-types';
import { RedirectUrisField } from './redirect-uris-field';

const FIELDS = ['name', 'redirectUris', 'oidcScopes', 'subjectType', 'sectorIdentifier'];
const TYPES = ['WEB', 'SPA', 'NATIVE'];

export function NewApplicationPage() {
  const { api } = useOrganization();
  const router = useRouter();
  const toast = useToast();
  const [type, setType] = useState('WEB');
  const [subjectType, setSubjectType] = useState('PUBLIC');
  const { run, isPending, problem } = useAction(async (form) => {
    const sector = form.get('sectorIdentifier')?.trim();
    const created = await api.applications.create({
      name: form.get('name').trim(),
      applicationType: type,
      redirectUris: toLines(form.get('redirectUris')),
      grantTypes: form.has('staysSignedIn')
        ? ['AUTHORIZATION_CODE', 'REFRESH_TOKEN']
        : ['AUTHORIZATION_CODE'],
      oidcScopes: form.getAll('oidcScopes'),
      subjectType,
      ...(sector && { sectorIdentifier: sector }),
    });
    toast('Application created');
    router.push(`/dashboard/applications/${created.id}`);
  });

  return (
    <>
      <PageHeader
        title="Create an application"
        trail={[{ href: '/dashboard/applications', label: 'Applications' }]}
      />
      <Panel>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            run(new FormData(event.currentTarget));
          }}
          className="max-w-xl space-y-7"
        >
          <Problem problem={problem} fields={FIELDS} />
          <TextField
            label="Name"
            name="name"
            required
            maxLength={200}
            hint="People see it when they sign in."
            error={problemOf(problem, 'name')}
          />
          <FieldGroup
            label="Type"
            hint="Decides how it proves who it is. It cannot be changed later."
          >
            {TYPES.map((value) => (
              <CheckboxField
                key={value}
                type="radio"
                name="applicationType"
                value={value}
                checked={type === value}
                onChange={() => setType(value)}
                label={APPLICATION_TYPES[value].label}
                hint={APPLICATION_TYPES[value].description}
              />
            ))}
          </FieldGroup>
          <RedirectUrisField applicationType={type} problem={problem} required />
          <FieldGroup
            label="OpenID Connect"
            hint="What the application may learn about people. Each person is asked first."
            error={problemOf(problem, 'oidcScopes')}
          >
            {OIDC_SCOPES.map(({ value, label, hint }) => (
              <CheckboxField
                key={value}
                name="oidcScopes"
                value={value}
                label={label}
                hint={hint}
                defaultChecked
              />
            ))}
          </FieldGroup>
          <CheckboxField
            name="staysSignedIn"
            label="Keep people signed in"
            hint="Issues refresh tokens, so that the application can get new access tokens by itself."
            defaultChecked
          />
          <SelectField
            label="Identifier of people (sub)"
            value={subjectType}
            onChange={(event) => setSubjectType(event.target.value)}
            options={[
              { value: 'PUBLIC', label: 'The same for all your applications' },
              { value: 'PAIRWISE', label: 'Different for each sector, so they cannot be compared' },
            ]}
            hint="It cannot be changed later, because applications store it."
            error={problemOf(problem, 'subjectType')}
          />
          {subjectType === 'PAIRWISE' && (
            <TextField
              label="Sector"
              name="sectorIdentifier"
              isOptional
              hint="Applications with the same sector get the same identifiers. Left empty, it is the host of the redirect URIs."
              error={problemOf(problem, 'sectorIdentifier')}
            />
          )}
          <div className="flex gap-2">
            <Button type="submit" variant="primary" isPending={isPending}>
              Create application
            </Button>
            <Button href="/dashboard/applications">Cancel</Button>
          </div>
        </form>
      </Panel>
    </>
  );
}
