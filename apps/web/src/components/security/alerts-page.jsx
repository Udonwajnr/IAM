'use client';

import { useOrganization } from '@/components/dashboard/organization-provider';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button, TextLink } from '@/components/ui/button';
import { FilterBar, FilterSelect } from '@/components/ui/filter-bar';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { Problem } from '@/components/ui/problem';
import { EmptyState, Loaded } from '@/components/ui/states';
import { Time } from '@/components/ui/time';
import { useToast } from '@/components/ui/toast';
import { useAction } from '@/hooks/use-action';
import { useFilters } from '@/hooks/use-filters';
import { usePagedQuery } from '@/hooks/use-query';
import { formatDuration, formatNumber, nameOf, toWords } from '@/lib/format';

const REFRESH_SECONDS = 60;
const STATUSES = [
  ['OPEN', 'Open'],
  ['ACKNOWLEDGED', 'Acknowledged'],
  ['RESOLVED', 'Resolved'],
];

/** The events an alert is about, in the audit log. */
function toLogLink({ subject }) {
  const filter =
    subject.type === 'ip_address'
      ? { search: subject.id }
      : subject.type === 'user'
        ? { actorId: subject.id }
        : { resourceId: subject.id };
  return `/dashboard/audit-logs?${new URLSearchParams(filter)}`;
}

export function AlertsPage() {
  const { api } = useOrganization();
  const [{ status }, setFilters] = useFilters(['status']);
  const alerts = usePagedQuery(
    `alerts ${status}`,
    (page, options) => api.alerts.list({ status, ...page }, options),
    { refreshSeconds: REFRESH_SECONDS },
  );
  return (
    <>
      <PageHeader
        title="Security alerts"
        description="Raised by fixed rules that count events of the audit log, such as many failed sign-ins to one account. This page looks for new ones every minute."
      />
      <Panel isFlush>
        <FilterBar>
          <FilterSelect
            label="All alerts"
            value={status}
            onChange={(value) => setFilters({ status: value })}
            options={STATUSES}
          />
        </FilterBar>
        <Loaded query={alerts}>
          {({ data }) =>
            data.length === 0 && alerts.page === 1 ? (
              <EmptyState title={status ? 'No alerts with this status' : 'No alerts'}>
                Nothing in the audit log has reached the limit of a rule.
              </EmptyState>
            ) : (
              <>
                <ul className="divide-line divide-y">
                  {data.map((alert) => (
                    <Alert key={alert.id} alert={alert} onChanged={alerts.reload} />
                  ))}
                </ul>
                {(alerts.goNext || alerts.goPrevious) && (
                  <div className="border-line flex justify-end gap-2 border-t px-5 py-3">
                    <Button size="sm" isPending={!alerts.goPrevious} onClick={alerts.goPrevious}>
                      Previous
                    </Button>
                    <Button size="sm" isPending={!alerts.goNext} onClick={alerts.goNext}>
                      Next
                    </Button>
                  </div>
                )}
              </>
            )
          }
        </Loaded>
      </Panel>
    </>
  );
}

function Alert({ alert, onChanged }) {
  const { api, can } = useOrganization();
  const toast = useToast();
  const { run, isPending, problem } = useAction(async (change, message) => {
    await change(alert.id);
    toast(message);
    onChanged();
  });
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4 px-5 py-4">
      <div className="min-w-0 flex-1 basis-80 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold">{alert.title}</h2>
          <StatusBadge status={alert.status} />
          <Badge tone={alert.severity === 'CRITICAL' ? 'negative' : 'warning'}>
            {toWords(alert.severity)}
          </Badge>
        </div>
        <p className="text-ink-soft mt-1 max-w-prose leading-relaxed">{alert.description}</p>
        <p className="mt-2 [overflow-wrap:anywhere]">
          {formatNumber(alert.eventCount)} events for {toWords(alert.subject.type).toLowerCase()}{' '}
          <span className="font-mono text-[0.8125rem]">{alert.subject.id}</span>, the last{' '}
          <Time value={alert.lastEventAt} />
        </p>
        <p className="text-ink-soft mt-1">
          The limit is {alert.threshold} within {formatDuration(alert.windowSeconds)}.
          {alert.acknowledgedBy && ` Acknowledged by ${nameOf(alert.acknowledgedBy)}.`}
          {alert.resolvedBy && ` Resolved by ${nameOf(alert.resolvedBy)}.`}
        </p>
        <p className="mt-2">
          <TextLink href={toLogLink(alert)}>Show the events</TextLink>
        </p>
        <div className="mt-3 empty:hidden">
          <Problem problem={problem} />
        </div>
      </div>
      {can('security-alerts:manage') && alert.status !== 'RESOLVED' && (
        <div className="flex gap-2">
          {alert.status === 'OPEN' && (
            <Button
              size="sm"
              isPending={isPending}
              onClick={() => run(api.alerts.acknowledge, 'Alert acknowledged')}
            >
              Acknowledge
            </Button>
          )}
          <Button
            size="sm"
            isPending={isPending}
            onClick={() => run(api.alerts.resolve, 'Alert resolved')}
          >
            Resolve
          </Button>
        </div>
      )}
    </li>
  );
}
