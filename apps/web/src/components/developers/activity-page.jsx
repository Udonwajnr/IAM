'use client';

import { AuditEvents } from '@/components/audit/audit-events';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { FilterBar, FilterSelect } from '@/components/ui/filter-bar';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { EmptyState } from '@/components/ui/states';
import { useFilters } from '@/hooks/use-filters';
import { useQuery } from '@/hooks/use-query';

/** Besides all requests of applications: what the audit log has about one part. */
const KINDS = {
  authorization: { label: 'Authorization and consent', query: { category: 'OAUTH' } },
  tokens: { label: 'Refresh tokens', query: { category: 'TOKEN' } },
  oidc: { label: 'OpenID Connect', query: { category: 'OIDC' } },
  failures: {
    label: 'Failed requests of applications',
    query: { actorType: 'API_CLIENT', outcome: 'FAILURE' },
  },
};

export function ActivityPage() {
  const { api, can } = useOrganization();
  const [{ kind, application }, setFilters] = useFilters(['kind', 'application']);
  const applications = useQuery(can('applications:read') ? 'applications' : null, (signal) =>
    api.applications.list({ limit: 100 }, { signal }),
  );
  return (
    <>
      <PageHeader
        title="API activity"
        description="What your applications ask of IdentityHub: codes, tokens and refused requests. For finding out why an integration does not work."
      />
      <Panel isFlush>
        <FilterBar>
          <FilterSelect
            label="All requests of applications"
            value={kind}
            onChange={(value) => setFilters({ kind: value })}
            options={Object.entries(KINDS).map(([key, { label }]) => [key, label])}
          />
          <FilterSelect
            label="All applications"
            value={application}
            onChange={(value) => setFilters({ application: value })}
            options={(applications.data?.data ?? []).map(({ id, name }) => [id, name])}
          />
        </FilterBar>
        <AuditEvents
          caption="API activity"
          query={{
            ...(KINDS[kind]?.query ?? { actorType: 'API_CLIENT' }),
            ...(application && { applicationId: application }),
          }}
          empty={
            <EmptyState title="No activity here yet">
              It appears as soon as an application exchanges a code or uses a token.
            </EmptyState>
          }
        />
      </Panel>
    </>
  );
}
