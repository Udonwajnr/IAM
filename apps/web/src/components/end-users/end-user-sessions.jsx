'use client';

import { useState } from 'react';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Select } from '@/components/ui/field';
import { Panel } from '@/components/ui/panel';
import { EmptyState } from '@/components/ui/states';
import { DataTable, MainCell } from '@/components/ui/table';
import { Time } from '@/components/ui/time';
import { useToast } from '@/components/ui/toast';
import { usePagedQuery } from '@/hooks/use-query';
import { describeDevice, nameOf } from '@/lib/format';

const TYPES = {
  DIRECT: 'Signed in to the application itself',
  BROWSER: 'Sign-in page of IdentityHub',
  OAUTH: 'Tokens of the application',
};
const STATUSES = [
  { value: 'ACTIVE', label: 'Active' },
  { value: '', label: 'All' },
  { value: 'EXPIRED', label: 'Expired' },
  { value: 'REVOKED', label: 'Revoked' },
];

export function EndUserSessions({ endUser }) {
  const { api, can } = useOrganization();
  const toast = useToast();
  const [status, setStatus] = useState('ACTIVE');
  // A session, or 'all'.
  const [revoking, setRevoking] = useState(null);
  const canRevoke = can('end-users:manage-sessions');
  const sessions = usePagedQuery(`sessions ${endUser.id} ${status}`, (page, options) =>
    api.endUsers.listSessions(endUser.id, { status, ...page }, options),
  );
  const name = nameOf(endUser);

  return (
    <Panel
      title="Sessions"
      description="In all your applications. Ending one takes effect at once here, and within minutes in APIs that check access tokens by themselves."
      actions={
        <>
          <Select
            aria-label="Status of the sessions"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
            options={STATUSES}
          />
          {canRevoke && <Button onClick={() => setRevoking('all')}>Revoke all sessions</Button>}
        </>
      }
      isFlush
    >
      <DataTable
        query={sessions}
        caption={`Sessions of ${name}`}
        empty={
          <EmptyState title={status === 'ACTIVE' ? 'Not signed in anywhere' : 'No sessions here'} />
        }
        columns={[
          {
            header: 'Application',
            cell: ({ application, type }) => (
              <MainCell title={application.name}>{TYPES[type]}</MainCell>
            ),
          },
          { header: 'Device', from: 'md', cell: ({ device }) => describeDevice(device) },
          {
            header: 'Last active',
            from: 'sm',
            cell: ({ lastActivityAt }) => <Time value={lastActivityAt} />,
          },
          {
            header: 'Second factor',
            from: 'lg',
            cell: ({ mfaVerifiedAt }) => (mfaVerifiedAt ? 'Used' : 'Not used'),
          },
          { header: 'Status', cell: (session) => <StatusBadge status={session.status} /> },
          {
            header: 'Actions',
            isHeaderHidden: true,
            cell: (session) =>
              canRevoke &&
              session.status === 'ACTIVE' && (
                <div className="flex justify-end">
                  <Button size="sm" onClick={() => setRevoking(session)}>
                    Revoke
                  </Button>
                </div>
              ),
          },
        ]}
      />
      <ConfirmDialog
        isOpen={revoking !== null}
        onClose={() => setRevoking(null)}
        title={
          revoking === 'all' ? `Revoke all sessions of ${name}?` : `Revoke this session of ${name}?`
        }
        confirmLabel={revoking === 'all' ? 'Revoke all sessions' : 'Revoke session'}
        onConfirm={async () => {
          if (revoking === 'all') {
            await api.endUsers.revokeAllSessions(endUser.id);
            toast('All sessions revoked');
          } else {
            await api.endUsers.revokeSession(endUser.id, revoking.id);
            toast('Session revoked');
          }
          sessions.reload();
        }}
      >
        They are signed out {revoking === 'all' ? 'of all your applications' : 'there'} and can sign
        in again. To prevent that, suspend them.
      </ConfirmDialog>
    </Panel>
  );
}
