'use client';

import { Ellipsis, Plus } from 'lucide-react';
import { useState } from 'react';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { Badge } from '@/components/ui/badge';
import { Button, IconButton } from '@/components/ui/button';
import { ConfirmDialog, FormDialog } from '@/components/ui/dialog';
import { SelectField, TextField } from '@/components/ui/field';
import { Menu, MenuItem } from '@/components/ui/menu';
import { Panel } from '@/components/ui/panel';
import { problemOf } from '@/components/ui/problem';
import { EmptyState } from '@/components/ui/states';
import { DataTable, MainCell } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { usePagedQuery, useQuery } from '@/hooks/use-query';
import { OIDC_SCOPES } from './application-types';
import { useApplication } from './application-frame';

const isStandard = ({ key }) => OIDC_SCOPES.some(({ value }) => value === key);

export function ApplicationScopes() {
  const { application } = useApplication();
  return <ScopeTable application={application} />;
}

/** @param application Needs only `id` and `name`. */
export function ScopeTable({ application }) {
  const { api, can } = useOrganization();
  const { scopes: scopeApi } = api.application(application.id);
  const toast = useToast();
  const [editing, setEditing] = useState(undefined);
  const [removing, setRemoving] = useState(null);
  const canManage = can('applications:manage-oauth');
  const scopes = usePagedQuery(`scopes ${application.id}`, (page, options) =>
    scopeApi.list(page, options),
  );
  const createButton = canManage && (
    <Button variant="primary" icon={Plus} onClick={() => setEditing(null)}>
      Create scope
    </Button>
  );

  return (
    <Panel
      title={`Scopes of ${application.name}`}
      description="What the application can ask people to allow. A scope limits the application: people never get more than their own roles permit."
      actions={createButton}
      isFlush
    >
      <DataTable
        query={scopes}
        caption={`Scopes of ${application.name}`}
        empty={
          <EmptyState title="No scopes yet" action={createButton}>
            Create one for each part of your API that this application may use, such as orders:read.
          </EmptyState>
        }
        columns={[
          {
            header: 'Scope',
            cell: (scope) => (
              <MainCell
                title={
                  <span className="flex flex-wrap items-center gap-2">
                    <code className="font-mono text-[0.8125rem]">{scope.key}</code>
                    {isStandard(scope) && <Badge>OpenID Connect</Badge>}
                  </span>
                }
              >
                {scope.description}
              </MainCell>
            ),
          },
          {
            header: 'Only for people with',
            from: 'md',
            cell: ({ permission }) =>
              permission ? (
                <code className="font-mono text-[0.8125rem]">{permission.key}</code>
              ) : (
                <span className="text-ink-soft">Everyone</span>
              ),
          },
          {
            header: 'Actions',
            isHeaderHidden: true,
            cell: (scope) =>
              canManage &&
              !isStandard(scope) && (
                <div className="flex justify-end">
                  <Menu trigger={<IconButton icon={Ellipsis} label={`Actions for ${scope.key}`} />}>
                    <MenuItem onSelect={() => setEditing(scope)}>Edit scope</MenuItem>
                    <MenuItem isDestructive onSelect={() => setRemoving(scope)}>
                      Delete scope
                    </MenuItem>
                  </Menu>
                </div>
              ),
          },
        ]}
      />
      {editing !== undefined && (
        <ScopeDialog
          scope={editing}
          application={application}
          onClose={() => setEditing(undefined)}
          onSaved={() => {
            toast(editing ? 'Scope saved' : 'Scope created');
            scopes.reload();
          }}
        />
      )}
      <ConfirmDialog
        isOpen={removing !== null}
        onClose={() => setRemoving(null)}
        title={`Delete the scope ${removing?.key}?`}
        confirmLabel="Delete scope"
        onConfirm={async () => {
          await scopeApi.remove(removing.id);
          toast('Scope deleted');
          scopes.reload();
        }}
      >
        {application.name} can no longer ask for it. While it still does, signing in to it fails.
      </ConfirmDialog>
    </Panel>
  );
}

function ScopeDialog({ scope, application, onClose, onSaved }) {
  const { api, can } = useOrganization();
  const { scopes, permissions: permissionApi } = api.application(application.id);
  const permissions = useQuery(can('application-roles:read') ? 'permissions' : null, (signal) =>
    permissionApi.list({ limit: 100 }, { signal }),
  );
  const options = permissions.data?.data ?? (scope?.permission ? [scope.permission] : []);
  return (
    <FormDialog
      isOpen
      onClose={onClose}
      title={scope ? `Edit ${scope.key}` : `Create a scope for ${application.name}`}
      submitLabel={scope ? 'Save scope' : 'Create scope'}
      fields={['key', 'description', 'permissionId']}
      onSubmit={async (form) => {
        const body = {
          description: form.get('description').trim(),
          permissionId: form.get('permissionId') || null,
        };
        await (scope
          ? scopes.update(scope.id, body)
          : scopes.create({ key: form.get('key').trim(), ...body }));
        onSaved();
      }}
    >
      {(problem) => (
        <>
          {!scope && (
            <TextField
              label="Name"
              name="key"
              required
              placeholder="orders:read"
              hint="In the form resource:action. It cannot be changed later."
              error={problemOf(problem, 'key')}
            />
          )}
          <TextField
            label="Description"
            name="description"
            required
            maxLength={200}
            defaultValue={scope?.description}
            hint="People read this when they are asked to allow it, such as “Read your orders”."
            error={problemOf(problem, 'description')}
          />
          <SelectField
            // The options come later than the dialog.
            key={options.length}
            label="Only for people with the permission"
            name="permissionId"
            defaultValue={scope?.permission?.id ?? ''}
            options={[
              { value: '', label: 'None: everyone can allow it' },
              ...options.map(({ id, key }) => ({ value: id, label: key })),
            ]}
            hint="For others, the scope is left out."
            error={problemOf(problem, 'permissionId')}
          />
        </>
      )}
    </FormDialog>
  );
}
