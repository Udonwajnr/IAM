'use client';

import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CopyValue } from '@/components/ui/copy';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { EmptyState } from '@/components/ui/states';
import { DataTable, MainCell } from '@/components/ui/table';
import { Time } from '@/components/ui/time';
import { usePagedQuery } from '@/hooks/use-query';
import { APPLICATION_TYPES } from './application-types';

export function ApplicationsPage() {
  const { api, can } = useOrganization();
  const applications = usePagedQuery('applications', (page, options) =>
    api.applications.list(page, options),
  );
  const createButton = can('applications:create') && (
    <Button variant="primary" icon={Plus} href="/dashboard/applications/new">
      Create application
    </Button>
  );
  return (
    <>
      <PageHeader
        title="Applications"
        description="The products of yours that people sign in to through IdentityHub."
        actions={createButton}
      />
      <Panel isFlush>
        <DataTable
          query={applications}
          caption="Applications"
          empty={
            <EmptyState title="No applications yet" action={createButton}>
              Register one to get a client ID and let people sign in to it.
            </EmptyState>
          }
          columns={[
            {
              header: 'Application',
              cell: ({ id, name, applicationType }) => (
                <MainCell
                  title={
                    <Link
                      href={`/dashboard/applications/${id}`}
                      className="underline-offset-4 hover:underline"
                    >
                      {name}
                    </Link>
                  }
                >
                  {APPLICATION_TYPES[applicationType].label}
                </MainCell>
              ),
            },
            {
              header: 'Client ID',
              from: 'md',
              cell: ({ clientId, name }) => (
                <CopyValue value={clientId} label={`client ID of ${name}`} />
              ),
            },
            { header: 'Status', cell: ({ status }) => <StatusBadge status={status} /> },
            { header: 'Created', from: 'lg', cell: ({ createdAt }) => <Time value={createdAt} /> },
          ]}
        />
      </Panel>
    </>
  );
}
