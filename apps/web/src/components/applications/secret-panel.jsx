'use client';

import { useState } from 'react';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { Button } from '@/components/ui/button';
import { DetailList, Panel } from '@/components/ui/panel';
import { EmptyState } from '@/components/ui/states';
import { Time } from '@/components/ui/time';
import { useApplication } from './application-frame';
import { SecretActions } from './secret-actions';

export function SecretPanel() {
  const { application, setApplication } = useApplication();
  const { can } = useOrganization();
  const [action, setAction] = useState(null);
  const isManaged = can('applications:manage-secrets');
  const { hasClientSecret, previousClientSecretExpiresAt: previousEnds } = application;
  return (
    <Panel
      title="Client secret"
      description="Proves to IdentityHub that a request comes from your server. Only a digest is stored, so it can be replaced but never looked up."
      actions={
        isManaged &&
        hasClientSecret && (
          <>
            <Button onClick={() => setAction('rotate')}>Rotate secret</Button>
            <Button onClick={() => setAction('remove')}>Remove secret</Button>
          </>
        )
      }
      isFlush={!hasClientSecret}
    >
      {hasClientSecret ? (
        <DetailList
          items={[
            { label: 'Created', value: <Time value={application.clientSecretCreatedAt} /> },
            {
              label: 'Last used',
              value: <Time value={application.clientSecretLastUsedAt} fallback="Not yet" />,
            },
            ...(previousEnds
              ? [
                  {
                    label: 'The one before works until',
                    value: <Time value={previousEnds} isExact />,
                  },
                ]
              : []),
          ]}
        />
      ) : (
        <EmptyState
          title="No client secret yet"
          action={
            isManaged && (
              <Button variant="primary" onClick={() => setAction('create')}>
                Create secret
              </Button>
            )
          }
        >
          The application cannot get tokens without one.
        </EmptyState>
      )}
      <SecretActions
        application={application}
        action={action}
        onClose={() => setAction(null)}
        onChanged={setApplication}
      />
    </Panel>
  );
}
