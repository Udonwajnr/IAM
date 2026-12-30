'use client';

import { useState } from 'react';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { StatusBadge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/states';
import { DataTable } from '@/components/ui/table';
import { Time } from '@/components/ui/time';
import { usePagedQuery } from '@/hooks/use-query';
import { describeAction } from '@/lib/format';
import { AuditEventPanel } from './audit-event-panel';

const ACTORS = {
  USER: 'Administrator',
  END_USER: 'End user',
  API_CLIENT: 'Application',
  SYSTEM: 'IdentityHub',
  ANONYMOUS: 'Not signed in',
};
export const describeActor = ({ type, name, email }) => name ?? email ?? ACTORS[type];

/**
 * Events of the audit log that match `query`, with their details in a panel.
 *
 * @param isShort For a few recent ones on a page about something else.
 */
export function AuditEvents({ caption, query, limit = 25, isShort = false, empty }) {
  const { api } = useOrganization();
  const [opened, setOpened] = useState(null);
  const events = usePagedQuery(`audit ${limit} ${JSON.stringify(query)}`, (page, options) =>
    api.auditLogs.list({ ...query, ...page, limit }, options),
  );

  const columns = [
    {
      header: 'Time',
      cell: ({ createdAt }) => <Time value={createdAt} isExact={!isShort} />,
    },
    {
      header: 'Action',
      cell: (event) => (
        <>
          <button
            type="button"
            onClick={() => setOpened(event)}
            className="decoration-line-strong min-w-36 text-left font-medium underline-offset-4 hover:underline"
          >
            {describeAction(event.action)}
          </button>
          {isShort && (
            <span className="text-ink-soft block text-[0.8125rem] [overflow-wrap:anywhere]">
              {describeActor(event.actor)}
            </span>
          )}
        </>
      ),
    },
    ...(isShort
      ? []
      : [
          {
            header: 'Actor',
            from: 'sm',
            cell: ({ actor }) => (
              <div className="min-w-28">
                <span className="[overflow-wrap:anywhere]">{describeActor(actor)}</span>
                {(actor.name || actor.email) && (
                  <span className="text-ink-soft block text-[0.8125rem]">{ACTORS[actor.type]}</span>
                )}
              </div>
            ),
          },
          { header: 'Category', from: 'xl', cell: ({ category }) => describeAction(category) },
          {
            header: 'Resource',
            from: 'lg',
            cell: ({ resource, application }) => (
              <span className="text-ink-soft">
                {resource?.type === 'application' && application?.name
                  ? application.name
                  : resource
                    ? describeAction(resource.type)
                    : 'None'}
              </span>
            ),
          },
        ]),
    { header: 'Outcome', cell: ({ outcome }) => <StatusBadge status={outcome} /> },
    ...(isShort
      ? []
      : [
          {
            header: 'IP address',
            from: 'xl',
            cell: ({ ipAddress }) => (
              <span className="text-ink-soft tabular-nums">{ipAddress ?? 'None'}</span>
            ),
          },
        ]),
  ];

  return (
    <>
      <DataTable
        query={isShort ? { ...events, goNext: null } : events}
        columns={columns}
        caption={caption}
        empty={
          empty ?? <EmptyState title="No events yet">What happens is recorded here.</EmptyState>
        }
      />
      <AuditEventPanel event={opened} onClose={() => setOpened(null)} />
    </>
  );
}
