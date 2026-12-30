'use client';

import { useOrganization } from '@/components/dashboard/organization-provider';
import { CheckboxField, FieldGroup } from '@/components/ui/field';
import { Loaded } from '@/components/ui/states';
import { useQuery } from '@/hooks/use-query';

/** Checkboxes for the roles of this organization, for forms. Read them as `roleIds`. */
export function RoleChoices({ selected = [], error }) {
  const { api, can } = useOrganization();
  const roles = useQuery('role-choices', (signal) => api.roles.list({ limit: 100 }, { signal }));
  return (
    <Loaded query={roles} lines={3}>
      {({ data }) => (
        <FieldGroup label="Roles" hint="A member has at least one." error={error}>
          {data.map(({ id, name, description, permissions }) => {
            const isGrantable = permissions.every(can);
            const isSelected = selected.includes(id);
            return (
              <CheckboxField
                key={id}
                name="roleIds"
                value={id}
                label={name}
                hint={
                  isGrantable || isSelected
                    ? description
                    : 'Allows more than your own roles, so you cannot give it.'
                }
                defaultChecked={isSelected}
                disabled={!isGrantable && !isSelected}
              />
            );
          })}
        </FieldGroup>
      )}
    </Loaded>
  );
}
