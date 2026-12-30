'use client';

import { useOrganization } from '@/components/dashboard/organization-provider';
import { TextLink } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { RoleTable } from './role-table';

export function MemberRolesPage() {
  const { api, can } = useOrganization();
  return (
    <>
      <PageHeader
        title="Member roles"
        description={
          <>
            What members may do in this dashboard and through the management API. Roles of end users
            belong to an application: open one under{' '}
            <TextLink href="/dashboard/applications">Applications</TextLink>.
          </>
        }
      />
      <RoleTable
        title="Roles"
        api={{
          roles: api.roles,
          permissions: { list: (_query, options) => api.permissions.list(options) },
        }}
        canGrant={can}
        allowed={{
          create: can('roles:create'),
          update: can('roles:update'),
          remove: can('roles:delete'),
        }}
        removeConsequence="Nobody can be given this role afterwards. A role that members still have, or that a pending invitation offers, cannot be deleted."
      />
    </>
  );
}
