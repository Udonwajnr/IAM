'use client';

import { AuditEvents } from '@/components/audit/audit-events';
import { TextLink } from '@/components/ui/button';
import { Panel } from '@/components/ui/panel';
import { EmptyState } from '@/components/ui/states';
import { useApplication } from './application-frame';

export function ApplicationActivity() {
  const { application } = useApplication();
  return (
    <Panel
      title="Activity"
      description="Sign-ins, tokens and changes of this application."
      actions={
        <TextLink href={`/dashboard/audit-logs?applicationId=${application.id}`}>
          Open in the audit log
        </TextLink>
      }
      isFlush
    >
      <AuditEvents
        caption={`Activity of ${application.name}`}
        query={{ applicationId: application.id }}
        empty={
          <EmptyState title="No activity yet">
            It appears here as soon as someone signs in or a setting changes.
          </EmptyState>
        }
      />
    </Panel>
  );
}
