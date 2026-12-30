'use client';

import { Ellipsis, Plus } from 'lucide-react';
import { useState } from 'react';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { RoleTable } from '@/components/roles/role-table';
import { Button, IconButton } from '@/components/ui/button';
import { ConfirmDialog, FormDialog } from '@/components/ui/dialog';
import { TextField } from '@/components/ui/field';
import { Menu, MenuItem } from '@/components/ui/menu';
import { Panel } from '@/components/ui/panel';
import { problemOf } from '@/components/ui/problem';
import { EmptyState } from '@/components/ui/states';
import { DataTable, MainCell } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { usePagedQuery } from '@/hooks/use-query';
import { useApplication } from './application-frame';

/** What end users may do in this application. Not the roles of members. */
export function ApplicationRoles() {
  const { application } = useApplication();
  const { api, can } = useOrganization();
  const roleApi = api.application(application.id);
  return (
    <>
      <RoleTable
        title="Roles of end users"
        description={`What people who sign in to ${application.name} may do in it. Give them out on the page of an end user.`}
        api={roleApi}
        allowed={{
          create: can('application-roles:create'),
          update: can('application-roles:update'),
          remove: can('application-roles:delete'),
        }}
        removeConsequence="Nobody can be given this role afterwards. A role that end users still have cannot be deleted."
      />
      <Permissions api={roleApi.permissions} applicationName={application.name} />
    </>
  );
}

function Permissions({ api, applicationName }) {
  const { can } = useOrganization();
  const toast = useToast();
  const [editing, setEditing] = useState(undefined);
  const [removing, setRemoving] = useState(null);
  const canManage = can('application-permissions:manage');
  const permissions = usePagedQuery('permissions', (page, options) => api.list(page, options));
  const createButton = canManage && (
    <Button icon={Plus} onClick={() => setEditing(null)}>
      Create permission
    </Button>
  );
  const close = () => setEditing(undefined);

  return (
    <Panel
      title="Permissions"
      description={`What there is to do in ${applicationName}. You define them, and your API checks them.`}
      actions={createButton}
      isFlush
    >
      <DataTable
        query={permissions}
        caption="Permissions"
        empty={
          <EmptyState title="No permissions yet" action={createButton}>
            Create one for each thing that not everyone may do, such as orders:refund.
          </EmptyState>
        }
        columns={[
          {
            header: 'Permission',
            cell: ({ name, description }) => <MainCell title={name}>{description}</MainCell>,
          },
          {
            header: 'Key',
            cell: ({ key }) => <code className="font-mono text-[0.8125rem]">{key}</code>,
          },
          {
            header: 'Actions',
            isHeaderHidden: true,
            cell: (permission) =>
              canManage && (
                <div className="flex justify-end">
                  <Menu
                    trigger={<IconButton icon={Ellipsis} label={`Actions for ${permission.key}`} />}
                  >
                    <MenuItem onSelect={() => setEditing(permission)}>Edit permission</MenuItem>
                    <MenuItem isDestructive onSelect={() => setRemoving(permission)}>
                      Delete permission
                    </MenuItem>
                  </Menu>
                </div>
              ),
          },
        ]}
      />
      <FormDialog
        isOpen={editing !== undefined}
        onClose={close}
        title={editing ? `Edit ${editing.key}` : 'Create a permission'}
        submitLabel={editing ? 'Save permission' : 'Create permission'}
        fields={['key', 'name', 'description']}
        onSubmit={async (form) => {
          const body = {
            name: form.get('name').trim(),
            description: form.get('description').trim() || null,
          };
          await (editing
            ? api.update(editing.id, body)
            : api.create({ key: form.get('key').trim(), ...body }));
          toast(editing ? 'Permission saved' : 'Permission created');
          permissions.reload();
        }}
      >
        {(problem) => (
          <>
            {!editing && (
              <TextField
                label="Key"
                name="key"
                required
                placeholder="orders:refund"
                hint="In the form resource:action. It cannot be changed later."
                error={problemOf(problem, 'key')}
              />
            )}
            <TextField
              label="Name"
              name="name"
              required
              maxLength={100}
              defaultValue={editing?.name}
              error={problemOf(problem, 'name')}
            />
            <TextField
              label="Description"
              name="description"
              isOptional
              maxLength={500}
              defaultValue={editing?.description ?? ''}
              error={problemOf(problem, 'description')}
            />
          </>
        )}
      </FormDialog>
      <ConfirmDialog
        isOpen={removing !== null}
        onClose={() => setRemoving(null)}
        title={`Delete the permission ${removing?.key}?`}
        confirmLabel="Delete permission"
        onConfirm={async () => {
          await api.remove(removing.id);
          toast('Permission deleted');
          permissions.reload();
        }}
      >
        A permission that a role, a scope or a policy still uses cannot be deleted.
      </ConfirmDialog>
    </Panel>
  );
}
