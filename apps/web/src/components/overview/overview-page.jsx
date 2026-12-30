'use client';

import { useState } from 'react';
import { AuditEvents } from '@/components/audit/audit-events';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { Button, TextLink } from '@/components/ui/button';
import { Select } from '@/components/ui/field';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { StatRow } from '@/components/ui/stat';
import { EmptyState, ErrorState, Loaded } from '@/components/ui/states';
import { useQuery } from '@/hooks/use-query';
import { formatNumber } from '@/lib/format';
import { SignInChart } from './sign-in-chart';

const REFRESH_SECONDS = 60;
const PERIODS = [
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
];

/** The numbers that this member may see. While loading, those of the roles. */
function toStats(numbers, can) {
  const { endUsers, applications, members, activeSessions, unresolvedAlerts } = numbers ?? {};
  const active = (counts) => counts && `${formatNumber(counts.active)} active`;
  return [
    {
      label: 'End users',
      href: '/dashboard/users',
      needs: 'end-users:read',
      value: endUsers?.total,
      note: active(endUsers),
    },
    {
      label: 'Sessions of end users',
      href: '/dashboard/users',
      needs: 'end-users:read',
      value: activeSessions,
      note: numbers && 'active now',
    },
    {
      label: 'Applications',
      href: '/dashboard/applications',
      needs: 'applications:read',
      value: applications?.total,
      note: active(applications),
    },
    {
      label: 'Members',
      href: '/dashboard/members',
      needs: 'members:read',
      value: members?.total,
      note: active(members),
    },
    {
      label: 'Security alerts',
      href: '/dashboard/security/alerts',
      needs: 'security-alerts:read',
      value: unresolvedAlerts,
      note: numbers && 'not resolved',
    },
  ].filter(({ needs }) => can(needs));
}

export function OverviewPage() {
  const { api, organization, can } = useOrganization();
  const [days, setDays] = useState('30');
  const statistics = useQuery(
    `statistics ${days}`,
    (signal) => api.statistics({ days }, { signal }),
    { keepPrevious: true, refreshSeconds: REFRESH_SECONDS },
  );
  const numbers = statistics.data;
  const stats = toStats(numbers, can);
  const canReadLog = can('audit-logs:read');

  return (
    <>
      <PageHeader title="Overview" description={`What is going on in ${organization.name}.`} />
      <div className="space-y-6">
        {statistics.error && !numbers ? (
          <Panel isFlush>
            <ErrorState error={statistics.error} onRetry={statistics.reload} />
          </Panel>
        ) : (
          stats.length > 0 && <StatRow stats={stats} />
        )}
        {numbers?.applications?.total === 0 && (
          <GettingStarted canCreate={can('applications:create')} />
        )}
        {canReadLog && (
          <Panel
            title="Sign-ins of end users"
            description="For each day in UTC. Failed ones include wrong passwords, wrong codes and refused single sign-on."
            actions={
              <Select
                aria-label="Period"
                value={days}
                onChange={(event) => setDays(event.target.value)}
                options={PERIODS}
              />
            }
          >
            <Loaded query={statistics}>
              {({ signIns }) =>
                signIns.some(({ succeeded, failed }) => succeeded + failed > 0) ? (
                  <SignInChart days={signIns} />
                ) : (
                  <EmptyState title="Nobody has signed in during this period">
                    Sign-ins appear here as soon as someone uses one of your applications.
                  </EmptyState>
                )
              }
            </Loaded>
          </Panel>
        )}
        {canReadLog && (
          <div className="grid items-start gap-6 xl:grid-cols-2">
            <Panel
              title="Needs a look"
              description="Warnings and refused attempts."
              actions={
                <TextLink href="/dashboard/audit-logs?severity=WARNING">All warnings</TextLink>
              }
              isFlush
            >
              <AuditEvents
                isShort
                caption="Recent warnings"
                limit={6}
                query={{ severity: 'WARNING' }}
                empty={
                  <EmptyState title="No warnings">Failed sign-ins would be listed here.</EmptyState>
                }
              />
            </Panel>
            <Panel
              title="Recent activity"
              description="Everything that was recorded."
              actions={<TextLink href="/dashboard/audit-logs">Audit log</TextLink>}
              isFlush
            >
              <AuditEvents isShort caption="Recent activity" limit={6} query={{}} />
            </Panel>
          </div>
        )}
      </div>
    </>
  );
}

function GettingStarted({ canCreate }) {
  return (
    <Panel isFlush>
      <EmptyState
        title="Register your first application"
        action={
          canCreate && (
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" href="/dashboard/applications/new">
                Create an application
              </Button>
              <Button href="/dashboard/developers/docs/quickstart">Read the quickstart</Button>
            </div>
          )
        }
      >
        People sign in to your product through an application. It gets a client ID, and the
        addresses it may send people back to.
      </EmptyState>
    </Panel>
  );
}
