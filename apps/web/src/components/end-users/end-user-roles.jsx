'use client';

import { useState } from 'react';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { Button } from '@/components/ui/button';
import { FormDialog } from '@/components/ui/dialog';
import { Select, SelectField } from '@/components/ui/field';
import { Panel } from '@/components/ui/panel';
import { Problem } from '@/components/ui/problem';
import { EmptyState, Loaded } from '@/components/ui/states';
import { DataTable, MainCell } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';
import { nameOf } from '@/lib/format';

/** Roles belong to one application, so that is chosen first. */
export function EndUserRoles({ endUser }) {
  const { api } = useOrganization();
  const [chosen, setChosen] = useState(null);
  const applications = useQuery('applications', (signal) =>
    api.applications.list({ limit: 100 }, { signal }),
  );
  return (
    <Loaded query={applications}>
      {({ data }) => {
        const application = data.find(({ id }) => id === chosen) ?? data[0];
        if (!application) {
          return (
            <Panel isFlush>
              <EmptyState title="No applications yet">
                End users have roles in an application, and there is none.
              </EmptyState>
            </Panel>
          );
        }
        return (
          <RolesInApplication
            key={application.id}
            endUser={endUser}
            application={application}
            picker={
              <Select
                aria-label="Application"
                value={application.id}
                onChange={(event) => setChosen(event.target.value)}
                options={data.map(({ id, name }) => ({ value: id, label: name }))}
              />
            }
          />
        );
      }}
    </Loaded>
  );
}

function RolesInApplication({ endUser, application, picker }) {
  const { api, can } = useOrganization();
  const { endUserRoles, roles: roleApi } = api.application(application.id);
  const toast = useToast();
  const [isAssigning, setIsAssigning] = useState(false);
  const canManage = can('end-users:manage-roles');
  const assigned = useQuery('assigned', (signal) => endUserRoles.list(endUser.id, { signal }));
  const all = useQuery('roles', (signal) => roleApi.list({ limit: 100 }, { signal }));
  const held = new Set(assigned.data?.data.map(({ id }) => id));
  const free = (all.data?.data ?? []).filter(({ id }) => !held.has(id));
  const { run, isPending, problem } = useAction(async (role) => {
    await endUserRoles.remove(endUser.id, role.id);
    toast(`Role ${role.name} removed`);
    assigned.reload();
  });
  const assignButton = canManage && free.length > 0 && (
    <Button variant="primary" onClick={() => setIsAssigning(true)}>
      Assign role
    </Button>
  );

  return (
    <Panel
      title={`Roles in ${application.name}`}
      description="What this person may do in the application. A change applies at once."
      actions={
        <>
          {picker}
          {assignButton}
        </>
      }
      isFlush
    >
      {problem && (
        <div className="px-5 pt-4">
          <Problem problem={problem} />
        </div>
      )}
      <DataTable
        query={{
          ...assigned,
          rows: assigned.data?.data,
          page: 1,
        }}
        caption={`Roles of ${nameOf(endUser)} in ${application.name}`}
        empty={
          <EmptyState title="No roles in this application">
            {all.data?.data.length === 0
              ? 'The application has no roles yet. Create them on its page.'
              : 'The person can sign in, and has no permissions beyond that.'}
          </EmptyState>
        }
        columns={[
          {
            header: 'Role',
            cell: ({ name, description }) => <MainCell title={name}>{description}</MainCell>,
          },
          {
            header: 'Permissions',
            from: 'sm',
            cell: ({ permissions }) => (
              <span className="text-ink-soft [overflow-wrap:anywhere]">
                {permissions.join(', ') || 'None'}
              </span>
            ),
          },
          {
            header: 'Actions',
            isHeaderHidden: true,
            cell: (role) =>
              canManage && (
                <div className="flex justify-end">
                  <Button size="sm" isPending={isPending} onClick={() => run(role)}>
                    Remove
                  </Button>
                </div>
              ),
          },
        ]}
      />
      <FormDialog
        isOpen={isAssigning}
        onClose={() => setIsAssigning(false)}
        title={`Assign a role in ${application.name}`}
        submitLabel="Assign role"
        onSubmit={async (form) => {
          await endUserRoles.assign(endUser.id, form.get('roleId'));
          toast('Role assigned');
          assigned.reload();
        }}
      >
        <SelectField
          label="Role"
          name="roleId"
          options={free.map(({ id, name }) => ({ value: id, label: name }))}
        />
      </FormDialog>
    </Panel>
  );
}
