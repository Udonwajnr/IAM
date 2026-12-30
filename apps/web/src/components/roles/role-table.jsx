'use client';

import { Ellipsis, Plus } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button, IconButton } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Menu, MenuItem } from '@/components/ui/menu';
import { Panel } from '@/components/ui/panel';
import { EmptyState } from '@/components/ui/states';
import { DataTable, MainCell } from '@/components/ui/table';
import { Time } from '@/components/ui/time';
import { useToast } from '@/components/ui/toast';
import { usePagedQuery } from '@/hooks/use-query';
import { RoleEditor } from './role-editor';

/**
 * Roles of members, or of one application's end users.
 *
 * @param allowed What this person may do: `{ create, update, remove }`.
 */
export function RoleTable({ title, description, api, allowed, canGrant, removeConsequence }) {
  const toast = useToast();
  const [editing, setEditing] = useState(undefined);
  const [removing, setRemoving] = useState(null);
  const roles = usePagedQuery('roles', (page, options) => api.roles.list(page, options));
  const createButton = allowed.create && (
    <Button variant="primary" icon={Plus} onClick={() => setEditing(null)}>
      Create role
    </Button>
  );

  return (
    <Panel title={title} description={description} actions={createButton} isFlush>
      <DataTable
        query={roles}
        caption={title}
        empty={
          <EmptyState title="No roles yet" action={createButton}>
            A role is a named set of permissions.
          </EmptyState>
        }
        columns={[
          {
            header: 'Role',
            cell: (role) => (
              <MainCell
                title={
                  <span className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEditing(role)}
                      className="decoration-line-strong text-left underline-offset-4 hover:underline"
                    >
                      {role.name}
                    </button>
                    {role.isSystem && <Badge>Built in</Badge>}
                  </span>
                }
              >
                {role.description}
              </MainCell>
            ),
          },
          {
            header: 'Key',
            from: 'md',
            cell: ({ key }) => <code className="font-mono text-[0.8125rem]">{key}</code>,
          },
          {
            header: 'Permissions',
            from: 'sm',
            cell: ({ permissions }) => <span className="tabular-nums">{permissions.length}</span>,
          },
          { header: 'Changed', from: 'lg', cell: ({ updatedAt }) => <Time value={updatedAt} /> },
          {
            header: 'Actions',
            isHeaderHidden: true,
            cell: (role) => (
              <div className="flex justify-end">
                <Menu trigger={<IconButton icon={Ellipsis} label={`Actions for ${role.name}`} />}>
                  <MenuItem onSelect={() => setEditing(role)}>
                    {allowed.update && !role.isSystem ? 'Edit role' : 'Show permissions'}
                  </MenuItem>
                  {allowed.remove && !role.isSystem && (
                    <MenuItem isDestructive onSelect={() => setRemoving(role)}>
                      Delete role
                    </MenuItem>
                  )}
                </Menu>
              </div>
            ),
          },
        ]}
      />
      {editing !== undefined && (
        <RoleEditor
          role={editing}
          api={api}
          canGrant={canGrant}
          isReadOnly={editing !== null && (editing.isSystem || !allowed.update)}
          onClose={() => setEditing(undefined)}
          onSaved={(message) => {
            setEditing(undefined);
            toast(message);
            roles.reload();
          }}
        />
      )}
      <ConfirmDialog
        isOpen={removing !== null}
        onClose={() => setRemoving(null)}
        title={`Delete the role ${removing?.name}?`}
        confirmLabel="Delete role"
        onConfirm={async () => {
          await api.roles.remove(removing.id);
          toast('Role deleted');
          roles.reload();
        }}
      >
        {removeConsequence}
      </ConfirmDialog>
    </Panel>
  );
}
