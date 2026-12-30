'use client';

import { useOrganization } from '@/components/dashboard/organization-provider';
import { Button } from '@/components/ui/button';
import { SelectField } from '@/components/ui/field';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { EmptyState, Loaded } from '@/components/ui/states';
import { useFilters } from '@/hooks/use-filters';
import { useQuery } from '@/hooks/use-query';
import { ScopeTable } from './application-scopes';

/** The same table as on the page of an application, for developers who start from scopes. */
export function ScopesPage() {
  const { api } = useOrganization();
  const [{ application: chosen }, setFilters] = useFilters(['application']);
  const applications = useQuery('applications', (signal) =>
    api.applications.list({ limit: 100 }, { signal }),
  );
  return (
    <>
      <PageHeader
        title="Scopes"
        description="What an application can ask people to allow. Each application has its own."
      />
      {applications.data?.data.length > 0 ? (
        <Chosen
          applications={applications.data.data}
          chosen={chosen}
          onChoose={(application) => setFilters({ application })}
        />
      ) : (
        <Panel isFlush>
          <Loaded query={applications}>
            {() => (
              <EmptyState
                title="No applications yet"
                action={<Button href="/dashboard/applications">Open applications</Button>}
              >
                Scopes belong to an application, so create one first.
              </EmptyState>
            )}
          </Loaded>
        </Panel>
      )}
    </>
  );
}

function Chosen({ applications, chosen, onChoose }) {
  const application = applications.find(({ id }) => id === chosen) ?? applications[0];
  return (
    <>
      <div className="mb-6 max-w-sm">
        <SelectField
          label="Application"
          value={application.id}
          onChange={(event) => onChoose(event.target.value)}
          options={applications.map(({ id, name }) => ({ value: id, label: name }))}
        />
      </div>
      <ScopeTable key={application.id} application={application} />
    </>
  );
}
