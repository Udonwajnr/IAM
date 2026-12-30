'use client';

import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FilterBar, FilterSelect } from '@/components/ui/filter-bar';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { EmptyState } from '@/components/ui/states';
import { DataTable, MainCell } from '@/components/ui/table';
import { Time } from '@/components/ui/time';
import { useFilters } from '@/hooks/use-filters';
import { usePagedQuery } from '@/hooks/use-query';
import { ACTIONS, EFFECTS } from './policy-options';
import { PolicyTest } from './policy-test';

export function PoliciesPage() {
  const { api, can } = useOrganization();
  const [filters, setFilters] = useFilters(['status', 'domain']);
  const isFiltered = Boolean(filters.status || filters.domain);
  const policies = usePagedQuery(`policies ${JSON.stringify(filters)}`, (page, options) =>
    api.policies.list({ ...filters, ...page }, options),
  );
  const createButton = can('policies:create') && (
    <Button variant="primary" icon={Plus} href="/dashboard/security/policies/new">
      Create policy
    </Button>
  );
  return (
    <>
      <PageHeader
        title="Policies"
        description="Roles say what someone may do. Policies limit it further, by who asks, what it is about and when."
        actions={createButton}
      />
      <div className="space-y-6">
        <Panel isFlush>
          <FilterBar>
            <FilterSelect
              label="All statuses"
              value={filters.status}
              onChange={(status) => setFilters({ status })}
              options={[
                ['DRAFT', 'Draft'],
                ['ACTIVE', 'Active'],
                ['DISABLED', 'Disabled'],
              ]}
            />
            <FilterSelect
              label="Members and end users"
              value={filters.domain}
              onChange={(domain) => setFilters({ domain })}
              options={[
                ['CONTROL_PLANE', 'About members'],
                ['DATA_PLANE', 'About end users'],
              ]}
            />
          </FilterBar>
          <DataTable
            query={policies}
            caption="Policies"
            empty={
              isFiltered ? (
                <EmptyState
                  title="No policies match these filters"
                  action={
                    <Button onClick={() => setFilters({ status: '', domain: '' })}>
                      Clear filters
                    </Button>
                  }
                />
              ) : (
                <EmptyState title="No policies yet" action={createButton}>
                  Roles alone decide, with one exception: renaming an application needs a policy
                  that allows it.
                </EmptyState>
              )
            }
            columns={[
              {
                header: 'Policy',
                cell: ({ id, name, key }) => (
                  <MainCell
                    title={
                      <Link
                        href={`/dashboard/security/policies/${id}`}
                        className="underline-offset-4 hover:underline"
                      >
                        {name}
                      </Link>
                    }
                  >
                    {key}
                  </MainCell>
                ),
              },
              {
                header: 'Controls',
                from: 'md',
                cell: ({ action }) => ACTIONS[action] ?? action,
              },
              {
                header: 'Effect',
                from: 'sm',
                cell: ({ activeVersion, effect }) => (
                  <Badge>{EFFECTS[(activeVersion ?? { effect }).effect]}</Badge>
                ),
              },
              { header: 'Status', cell: ({ status }) => <StatusBadge status={status} /> },
              {
                header: 'Changed',
                from: 'lg',
                cell: ({ updatedAt }) => <Time value={updatedAt} />,
              },
            ]}
          />
        </Panel>
        {can('policies:evaluate') && <PolicyTest />}
      </div>
    </>
  );
}
