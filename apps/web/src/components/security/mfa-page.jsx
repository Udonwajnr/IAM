'use client';

import Link from 'next/link';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { EmptyState, Loaded } from '@/components/ui/states';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { usePagedQuery, useQuery } from '@/hooks/use-query';
import { RequirementForm } from './requirement-form';

export function MfaPage() {
  const { api, can } = useOrganization();
  const toast = useToast();
  const policy = useQuery('mfa-policy', (signal) => api.mfaPolicy.get({ signal }));
  return (
    <>
      <PageHeader
        title="Second factor"
        description="Who needs a code from an authenticator app besides their password. Whoever has not set one up does so at the next sign-in."
      />
      <div className="space-y-6">
        <Panel title="This organization">
          <Loaded query={policy}>
            {({ members, endUsers, updatedAt }) => (
              <RequirementForm
                key={updatedAt}
                groups={[
                  {
                    name: 'members',
                    label: 'Members',
                    hint: 'People who use this dashboard. You need your own second factor before you can require it.',
                    value: members,
                    options: [
                      { value: 'OPTIONAL', label: 'Their choice' },
                      { value: 'ADMINISTRATORS', label: 'Required for administrators' },
                      { value: 'EVERYONE', label: 'Required for everyone' },
                    ],
                  },
                  {
                    name: 'endUsers',
                    label: 'End users',
                    hint: 'People who sign in to your applications.',
                    value: endUsers,
                    options: [
                      {
                        value: 'OPTIONAL',
                        label: 'Their choice, unless an application requires it',
                      },
                      { value: 'REQUIRED', label: 'Required in all applications' },
                    ],
                  },
                ]}
                isReadOnly={!can('mfa-policy:update')}
                onSave={async (body) => {
                  policy.setData(await api.mfaPolicy.set(body));
                  toast('Second factor saved');
                }}
              />
            )}
          </Loaded>
        </Panel>
        {can('applications:read') && <Applications />}
      </div>
    </>
  );
}

function Applications() {
  const { api } = useOrganization();
  // One request for each application of the page, so the pages are short.
  const applications = usePagedQuery('applications', async (page, options) => {
    const { data, nextCursor } = await api.applications.list({ limit: 10, ...page }, options);
    const policies = await Promise.all(
      data.map(({ id }) => api.applications.getMfaPolicy(id, options)),
    );
    return { data: data.map((one, index) => ({ ...one, policy: policies[index] })), nextCursor };
  });
  return (
    <Panel
      title="Applications"
      description="An application can require it when the organization does not. It cannot switch off what the organization requires."
      isFlush
    >
      <DataTable
        query={applications}
        caption="Second factor by application"
        empty={<EmptyState title="No applications yet" />}
        columns={[
          {
            header: 'Application',
            cell: ({ id, name }) => (
              <Link
                href={`/dashboard/applications/${id}/settings`}
                className="font-medium underline-offset-4 [overflow-wrap:anywhere] hover:underline"
              >
                {name}
              </Link>
            ),
          },
          {
            header: 'Own setting',
            cell: ({ policy }) =>
              policy.endUsers.requirement === 'REQUIRED' ? 'Required' : 'Their choice',
          },
          {
            header: 'In force',
            cell: ({ policy }) =>
              policy.effective.requirement === 'REQUIRED' ? 'Required' : 'Their choice',
          },
        ]}
      />
    </Panel>
  );
}
