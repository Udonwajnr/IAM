'use client';

import { useState } from 'react';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/field';
import { Problem, problemOf } from '@/components/ui/problem';
import { Loaded } from '@/components/ui/states';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';
import { PermissionPicker } from './permission-picker';

const FIELDS = ['name', 'key', 'description'];

/**
 * Creates or changes a role, for members and for applications alike.
 *
 * @param role Null for a new one.
 * @param api `{ roles, permissions }` of the organization or the application.
 */
export function RoleEditor({ role, api, canGrant, isReadOnly = false, onClose, onSaved }) {
  const permissions = useQuery('permissions', async (signal) => {
    const all = [];
    let cursor;
    do {
      const page = await api.permissions.list({ limit: 100, cursor }, { signal });
      all.push(...page.data);
      cursor = page.nextCursor;
    } while (cursor);
    return all;
  });
  return (
    <Dialog
      isOpen
      width="lg"
      onClose={onClose}
      title={role ? role.name : 'Create a role'}
      description={
        isReadOnly
          ? 'This role comes with IdentityHub and cannot be changed.'
          : 'Everyone with this role can do what is selected.'
      }
    >
      <Loaded query={permissions} lines={8}>
        {(data) => (
          <RoleForm permissions={data} {...{ role, api, canGrant, isReadOnly, onClose, onSaved }} />
        )}
      </Loaded>
    </Dialog>
  );
}

function RoleForm({ role, api, permissions, canGrant, isReadOnly, onClose, onSaved }) {
  const held = new Set(role?.permissions);
  const before = permissions.filter(({ key }) => held.has(key)).map(({ id }) => id);
  const [selected, setSelected] = useState(() => new Set(before));
  const { run, isPending, problem } = useAction(async (form) => {
    const name = form.get('name').trim();
    const description = form.get('description').trim() || null;
    const permissionIds = [...selected];
    if (!role) {
      await api.roles.create({ key: form.get('key').trim(), name, description, permissionIds });
      return;
    }
    if (name !== role.name || description !== role.description) {
      await api.roles.update(role.id, { name, description });
    }
    if (permissionIds.length !== before.length || before.some((id) => !selected.has(id))) {
      await api.roles.setPermissions(role.id, permissionIds);
    }
  });

  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        if (await run(new FormData(event.currentTarget)))
          onSaved(role ? 'Role saved' : 'Role created');
      }}
      className="space-y-5"
    >
      <Problem problem={problem} fields={FIELDS} />
      {!isReadOnly && (
        <>
          <TextField
            label="Name"
            name="name"
            required
            maxLength={100}
            defaultValue={role?.name}
            error={problemOf(problem, 'name')}
          />
          {!role && (
            <TextField
              label="Key"
              name="key"
              required
              pattern="[a-z][a-z0-9_\-]*"
              title="Lowercase letters, digits, hyphens and underscores"
              hint="Used in policies and by the API, such as support-agent. It cannot be changed later."
              error={problemOf(problem, 'key')}
            />
          )}
          <TextField
            label="Description"
            name="description"
            isOptional
            maxLength={500}
            defaultValue={role?.description ?? ''}
            error={problemOf(problem, 'description')}
          />
        </>
      )}
      {permissions.length > 0 ? (
        <PermissionPicker
          permissions={permissions}
          selected={selected}
          onChange={setSelected}
          canGrant={canGrant}
          isReadOnly={isReadOnly}
        />
      ) : (
        <p className="text-ink-soft text-sm">
          There are no permissions yet. Create the permissions first, then give them to roles.
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>{isReadOnly ? 'Close' : 'Cancel'}</Button>
        {!isReadOnly && (
          <Button type="submit" variant="primary" isPending={isPending}>
            {role ? 'Save role' : 'Create role'}
          </Button>
        )}
      </div>
    </form>
  );
}
