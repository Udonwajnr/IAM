'use client';

import { Download } from 'lucide-react';
import { useState } from 'react';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { Button } from '@/components/ui/button';
import { FilterBar, FilterChip, FilterDate, FilterSelect } from '@/components/ui/filter-bar';
import { Menu, MenuItem, MenuLabel } from '@/components/ui/menu';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { Problem } from '@/components/ui/problem';
import { SearchField } from '@/components/ui/search-field';
import { EmptyState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { useAction } from '@/hooks/use-action';
import { useFilters } from '@/hooks/use-filters';
import { saveFile } from '@/lib/navigation';
import { AuditEvents } from './audit-events';

const CATEGORIES = [
  ['AUTHENTICATION', 'Authentication'],
  ['AUTHORIZATION', 'Authorization'],
  ['SESSION', 'Sessions'],
  ['TOKEN', 'Tokens'],
  ['MFA', 'Second factor'],
  ['OAUTH', 'OAuth'],
  ['OIDC', 'OpenID Connect'],
  ['SSO', 'Single sign-on'],
  ['IDENTITY', 'Identities'],
  ['APPLICATION', 'Applications'],
  ['ORGANIZATION', 'Organization'],
  ['MEMBERSHIP', 'Members'],
  ['SECURITY', 'Security'],
];
const OUTCOMES = [
  ['SUCCESS', 'Success'],
  ['FAILURE', 'Failure'],
  ['DENIED', 'Denied'],
];
const SEVERITIES = [
  ['INFO', 'Info'],
  ['NOTICE', 'Notice'],
  ['WARNING', 'Warning'],
  ['CRITICAL', 'Critical'],
];
const ACTOR_TYPES = [
  ['USER', 'Administrators'],
  ['END_USER', 'End users'],
  ['API_CLIENT', 'Applications'],
  ['SYSTEM', 'IdentityHub'],
  ['ANONYMOUS', 'Not signed in'],
];
/** Set by links from other pages. */
const LINKED = {
  action: 'Action',
  actorId: 'Actor ID',
  applicationId: 'Application ID',
  resourceType: 'Resource type',
  resourceId: 'Resource ID',
};
const FILTERS = [
  'search',
  'category',
  'outcome',
  'severity',
  'actorType',
  'fromDay',
  'toDay',
  ...Object.keys(LINKED),
];

/** Days are those of the person looking. The last one is included. */
function toQuery({ fromDay, toDay, ...filters }) {
  const set = Object.fromEntries(Object.entries(filters).filter(([, value]) => value));
  if (fromDay) set.from = new Date(`${fromDay}T00:00:00`).toISOString();
  if (toDay) set.to = new Date(`${toDay}T23:59:59.999`).toISOString();
  return set;
}

export function AuditLogPage() {
  const { can } = useOrganization();
  const [filters, setFilters] = useFilters(FILTERS);
  const [exportProblem, setExportProblem] = useState(null);
  const set = (name) => (value) => setFilters({ [name]: value });
  const query = toQuery(filters);
  const isFiltered = Object.keys(query).length > 0;
  const clear = () => setFilters(Object.fromEntries(FILTERS.map((name) => [name, ''])));

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Who did what in this organization, newest first. Events cannot be changed or removed here."
        actions={
          can('audit-logs:export') && <ExportMenu query={query} onProblem={setExportProblem} />
        }
      />
      <div className="mb-4 empty:hidden">
        <Problem problem={exportProblem} />
      </div>
      <Panel isFlush>
        <FilterBar>
          <SearchField label="Search events" value={filters.search} onChange={set('search')} />
          <FilterSelect
            label="All categories"
            value={filters.category}
            onChange={set('category')}
            options={CATEGORIES}
          />
          <FilterSelect
            label="All outcomes"
            value={filters.outcome}
            onChange={set('outcome')}
            options={OUTCOMES}
          />
          <FilterSelect
            label="All actors"
            value={filters.actorType}
            onChange={set('actorType')}
            options={ACTOR_TYPES}
          />
          <FilterSelect
            label="All severities"
            value={filters.severity}
            onChange={set('severity')}
            options={SEVERITIES}
          />
          <FilterDate
            label="From"
            value={filters.fromDay}
            max={filters.toDay || undefined}
            onChange={set('fromDay')}
          />
          <FilterDate
            label="To"
            value={filters.toDay}
            min={filters.fromDay || undefined}
            onChange={set('toDay')}
          />
          {Object.entries(LINKED).map(
            ([name, label]) =>
              filters[name] && (
                <FilterChip
                  key={name}
                  label={label}
                  value={filters[name]}
                  onRemove={() => set(name)('')}
                />
              ),
          )}
          {isFiltered && (
            <Button variant="quiet" onClick={clear}>
              Clear filters
            </Button>
          )}
        </FilterBar>
        <AuditEvents
          caption="Audit log"
          query={query}
          empty={
            isFiltered ? (
              <EmptyState
                title="No events match these filters"
                action={<Button onClick={clear}>Clear filters</Button>}
              >
                Search finds names of actions, request IDs, IP addresses and IDs of records.
              </EmptyState>
            ) : undefined
          }
        />
      </Panel>
    </>
  );
}

function ExportMenu({ query, onProblem }) {
  const { api, organization } = useOrganization();
  const toast = useToast();
  const { run, isPending } = useAction(async (format) => {
    onProblem(null);
    try {
      const file = await api.auditLogs.export({ ...query, format });
      const today = new Date().toISOString().slice(0, 10);
      saveFile(file, `${organization.slug}-audit-log-${today}.${format}`);
      toast('Audit log exported');
    } catch (err) {
      onProblem(err);
      throw err;
    }
  });
  return (
    <Menu
      trigger={
        <Button icon={Download} isPending={isPending}>
          {isPending ? 'Exporting' : 'Export'}
        </Button>
      }
    >
      <MenuLabel>Everything that matches the filters</MenuLabel>
      <MenuItem onSelect={() => run('csv')}>CSV, for spreadsheets</MenuItem>
      <MenuItem onSelect={() => run('ndjson')}>JSON lines, for programs</MenuItem>
    </Menu>
  );
}
