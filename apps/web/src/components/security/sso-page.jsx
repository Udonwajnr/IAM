'use client';

import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { StatusBadge } from '@/components/ui/badge';
import { Button, TextLink } from '@/components/ui/button';
import { FormDialog } from '@/components/ui/dialog';
import { CheckboxField, FieldGroup, SelectField, TextField } from '@/components/ui/field';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { Problem, problemOf } from '@/components/ui/problem';
import { EmptyState, Loaded } from '@/components/ui/states';
import { DataTable, MainCell } from '@/components/ui/table';
import { Time } from '@/components/ui/time';
import { useToast } from '@/components/ui/toast';
import { useAction } from '@/hooks/use-action';
import { usePagedQuery, useQuery } from '@/hooks/use-query';
import { PROVIDER_TYPES } from './sso-options';

export function SsoPage() {
  const { api, can } = useOrganization();
  const router = useRouter();
  const [isCreating, setIsCreating] = useState(false);
  const connections = usePagedQuery('connections', (page, options) =>
    api.ssoConnections.list(page, options),
  );
  const createButton = can('sso-connections:create') && (
    <Button variant="primary" icon={Plus} onClick={() => setIsCreating(true)}>
      Create connection
    </Button>
  );
  return (
    <>
      <PageHeader
        title="Single sign-on"
        description="Lets end users sign in with the account of their company. A connection links one identity provider, such as Entra ID or Okta."
        actions={createButton}
      />
      <div className="space-y-6">
        <Panel title="Connections" isFlush>
          <DataTable
            query={connections}
            caption="Connections"
            empty={
              <EmptyState title="No connections yet" action={createButton}>
                You need access to the settings of the identity provider. The{' '}
                <TextLink href="/dashboard/developers/docs/single-sign-on">guide</TextLink> goes
                through it step by step.
              </EmptyState>
            }
            columns={[
              {
                header: 'Connection',
                cell: ({ id, name, providerType }) => (
                  <MainCell
                    title={
                      <Link
                        href={`/dashboard/security/sso/${id}`}
                        className="underline-offset-4 hover:underline"
                      >
                        {name}
                      </Link>
                    }
                  >
                    {PROVIDER_TYPES[providerType]}
                  </MainCell>
                ),
              },
              {
                header: 'Protocol',
                from: 'sm',
                cell: ({ protocol }) => (protocol === 'OIDC' ? 'OpenID Connect' : 'SAML 2.0'),
              },
              { header: 'Status', cell: ({ status }) => <StatusBadge status={status} /> },
              {
                header: 'Changed',
                from: 'md',
                cell: ({ updatedAt }) => <Time value={updatedAt} />,
              },
            ]}
          />
        </Panel>
        <SsoPolicy />
      </div>
      <FormDialog
        isOpen={isCreating}
        onClose={() => setIsCreating(false)}
        title="Create a connection"
        description="Starts as a draft. Nobody can use it until you have tested and activated it."
        submitLabel="Create connection"
        fields={['name']}
        onSubmit={async (form) => {
          const created = await api.ssoConnections.create({
            name: form.get('name').trim(),
            providerType: form.get('providerType'),
            [form.get('protocol')]: {},
          });
          router.push(`/dashboard/security/sso/${created.id}`);
        }}
      >
        {(problem) => (
          <>
            <TextField
              label="Name"
              name="name"
              required
              maxLength={100}
              placeholder="Acme Entra ID"
              hint="People see it on the sign-in page when this is the default connection."
              error={problemOf(problem, 'name')}
            />
            <SelectField
              label="Identity provider"
              name="providerType"
              options={Object.entries(PROVIDER_TYPES).map(([value, label]) => ({ value, label }))}
            />
            <FieldGroup label="Protocol" hint="It cannot be changed later.">
              <CheckboxField
                type="radio"
                name="protocol"
                value="oidc"
                defaultChecked
                label="OpenID Connect"
                hint="Take this one when the provider offers both."
              />
              <CheckboxField type="radio" name="protocol" value="saml" label="SAML 2.0" />
            </FieldGroup>
          </>
        )}
      </FormDialog>
    </>
  );
}

function SsoPolicy() {
  const { api, can } = useOrganization();
  const policy = useQuery('sso-policy', (signal) => api.ssoPolicy.get({ signal }));
  const connections = useQuery('active-connections', (signal) =>
    api.ssoConnections.list({ limit: 100 }, { signal }),
  );
  return (
    <Panel title="Use of single sign-on" description="For all applications of this organization.">
      <Loaded query={policy} lines={3}>
        {(data) => (
          <Loaded query={connections} lines={3}>
            {(all) => (
              <SsoPolicyForm
                key={data.updatedAt}
                policy={data}
                connections={all.data}
                isReadOnly={!can('sso-policy:update')}
                onSaved={policy.setData}
              />
            )}
          </Loaded>
        )}
      </Loaded>
    </Panel>
  );
}

function SsoPolicyForm({ policy, connections, isReadOnly, onSaved }) {
  const { api } = useOrganization();
  const toast = useToast();
  const { run, isPending, problem } = useAction(async (form) => {
    onSaved(
      await api.ssoPolicy.update({
        enforcement: form.get('enforcement'),
        defaultConnectionId: form.get('defaultConnectionId') || null,
      }),
    );
    toast('Use of single sign-on saved');
  });
  const choices = connections.filter(
    ({ id, status }) => status === 'ACTIVE' || id === policy.defaultConnectionId,
  );
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        run(new FormData(event.currentTarget));
      }}
    >
      <fieldset disabled={isReadOnly} className="max-w-xl space-y-6">
        <legend className="sr-only">Use of single sign-on</legend>
        <Problem problem={problem} fields={['defaultConnectionId']} />
        <SelectField
          label="Default connection"
          name="defaultConnectionId"
          defaultValue={policy.defaultConnectionId ?? ''}
          options={[
            { value: '', label: 'None: by the domain of the email address' },
            ...choices.map(({ id, name }) => ({ value: id, label: name })),
          ]}
          hint="Offered to everyone on the sign-in page. Only active connections can be chosen."
          error={problemOf(problem, 'defaultConnectionId')}
        />
        <FieldGroup label="Passwords">
          <CheckboxField
            type="radio"
            name="enforcement"
            value="OPTIONAL"
            defaultChecked={policy.enforcement === 'OPTIONAL'}
            label="People can also use a password"
          />
          <CheckboxField
            type="radio"
            name="enforcement"
            value="REQUIRED"
            defaultChecked={policy.enforcement === 'REQUIRED'}
            label="Single sign-on only"
            hint="Nobody can sign in with a password, and sessions that started with a password end. Try the connection yourself first."
          />
        </FieldGroup>
        {!isReadOnly && (
          <Button type="submit" variant="primary" isPending={isPending}>
            Save changes
          </Button>
        )}
      </fieldset>
    </form>
  );
}
