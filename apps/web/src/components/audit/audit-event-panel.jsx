'use client';

import { StatusBadge } from '@/components/ui/badge';
import { TextLink } from '@/components/ui/button';
import { CodeBlock, CopyValue } from '@/components/ui/copy';
import { Dialog } from '@/components/ui/dialog';
import { DetailList } from '@/components/ui/panel';
import { Time } from '@/components/ui/time';
import { describeAction } from '@/lib/format';
import { describeActor } from './audit-events';

/** Pages about the things that events name. */
const RESOURCE_PAGES = {
  end_user: (id) => `/dashboard/users/${id}`,
  application: (id) => `/dashboard/applications/${id}`,
  sso_connection: (id) => `/dashboard/security/sso/${id}`,
  policy: (id) => `/dashboard/security/policies/${id}`,
};

const id = (value, label) => value && <CopyValue value={value} label={label} />;

/** Everything that was recorded about one event. */
export function AuditEventPanel({ event, onClose }) {
  return (
    <Dialog
      isPanel
      isOpen={event !== null}
      onClose={onClose}
      title={event ? describeAction(event.action) : ''}
    >
      {event && <EventDetails event={event} />}
    </Dialog>
  );
}

function EventDetails({ event }) {
  const { actor, resource, application, metadata } = event;
  const page = resource?.id && RESOURCE_PAGES[resource.type]?.(resource.id);
  return (
    <div className="space-y-6">
      <DetailList
        items={[
          { label: 'Time', value: <Time value={event.createdAt} isExact /> },
          { label: 'Outcome', value: <StatusBadge status={event.outcome} /> },
          { label: 'Severity', value: <StatusBadge status={event.severity} /> },
          { label: 'Action', value: <CopyValue value={event.action} label="action" /> },
          { label: 'Category', value: describeAction(event.category) },
          {
            label: 'Actor',
            value: (
              <>
                {describeActor(actor)}
                {actor.name && actor.email && (
                  <span className="text-ink-soft block">{actor.email}</span>
                )}
                {actor.type === 'ANONYMOUS' && (
                  <span className="text-ink-soft block">
                    Nobody had proved who they are at this point.
                  </span>
                )}
              </>
            ),
          },
          { label: 'Actor ID', value: id(actor.id, 'actor ID') },
          {
            label: 'Resource',
            value: resource && (
              <>
                {page ? (
                  <TextLink href={page}>{describeAction(resource.type)}</TextLink>
                ) : (
                  describeAction(resource.type)
                )}
                {resource.id && (
                  <span className="mt-1 block">{id(resource.id, 'resource ID')}</span>
                )}
              </>
            ),
          },
          { label: 'Application', value: application && (application.name ?? application.id) },
          { label: 'IP address', value: event.ipAddress },
          { label: 'Browser', value: event.userAgent },
          { label: 'Session ID', value: id(event.sessionId, 'session ID') },
          { label: 'Request ID', value: id(event.requestId, 'request ID') },
          { label: 'Event ID', value: id(event.id, 'event ID') },
        ]}
      />
      {Object.keys(metadata).length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-semibold">Details</h3>
          <CodeBlock code={JSON.stringify(metadata, null, 2)} label="details" />
        </div>
      )}
    </div>
  );
}
