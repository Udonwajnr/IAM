'use client';

import { UserPlus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FilterBar, FilterSelect } from '@/components/ui/filter-bar';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { SearchField } from '@/components/ui/search-field';
import { EmptyState } from '@/components/ui/states';
import { DataTable, MainCell } from '@/components/ui/table';
import { Time } from '@/components/ui/time';
import { useToast } from '@/components/ui/toast';
import { useFilters } from '@/hooks/use-filters';
import { usePagedQuery } from '@/hooks/use-query';
import { nameOf } from '@/lib/format';
import { EndUserDialog } from './end-user-dialog';

const STATUSES = [
  ['ACTIVE', 'Active'],
  ['SUSPENDED', 'Suspended'],
];

export function EndUsersPage() {
  const { api, can } = useOrganization();
  const router = useRouter();
  const toast = useToast();
  const [isCreating, setIsCreating] = useState(false);
  const [{ search, status }, setFilters] = useFilters(['search', 'status']);
  const endUsers = usePagedQuery(`end-users ${search} ${status}`, (page, options) =>
    api.endUsers.list({ search, status, ...page }, options),
  );
  const createButton = can('end-users:create') && (
    <Button variant="primary" icon={UserPlus} onClick={() => setIsCreating(true)}>
      Create end user
    </Button>
  );

  return (
    <>
      <PageHeader
        title="End users"
        description="People who sign in to your applications. They have no access to this dashboard: those who do are members."
        actions={createButton}
      />
      <Panel isFlush>
        <FilterBar>
          <SearchField
            label="Search end users"
            value={search}
            onChange={(value) => setFilters({ search: value })}
          />
          <FilterSelect
            label="All statuses"
            value={status}
            onChange={(value) => setFilters({ status: value })}
            options={STATUSES}
          />
        </FilterBar>
        <DataTable
          query={endUsers}
          caption="End users"
          empty={
            search || status ? (
              <EmptyState title="No end users match">
                Search looks at names, usernames and email addresses.
              </EmptyState>
            ) : (
              <EmptyState title="No end users yet" action={createButton}>
                They appear here when they register in one of your applications, or when you create
                them.
              </EmptyState>
            )
          }
          columns={[
            {
              header: 'End user',
              cell: (endUser) => (
                <MainCell
                  title={
                    <Link
                      href={`/dashboard/users/${endUser.id}`}
                      className="underline-offset-4 hover:underline"
                    >
                      {nameOf(endUser)}
                    </Link>
                  }
                >
                  {endUser.name && endUser.email}
                </MainCell>
              ),
            },
            { header: 'Username', from: 'lg', cell: ({ username }) => username },
            {
              header: 'Email verified',
              from: 'md',
              cell: ({ emailVerifiedAt }) => (emailVerifiedAt ? 'Yes' : 'No'),
            },
            { header: 'Status', cell: (endUser) => <StatusBadge status={endUser.status} /> },
            { header: 'Created', from: 'sm', cell: ({ createdAt }) => <Time value={createdAt} /> },
          ]}
        />
      </Panel>
      <EndUserDialog
        isOpen={isCreating}
        onClose={() => setIsCreating(false)}
        onSubmit={api.endUsers.create}
        onSaved={(created) => {
          toast('End user created');
          router.push(`/dashboard/users/${created.id}`);
        }}
      />
    </>
  );
}
