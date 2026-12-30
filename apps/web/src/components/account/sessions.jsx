'use client';

import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Panel } from '@/components/ui/panel';
import { EmptyState } from '@/components/ui/states';
import { DataTable, MainCell } from '@/components/ui/table';
import { Time } from '@/components/ui/time';
import { useToast } from '@/components/ui/toast';
import { useAuth } from '@/components/dashboard/auth-provider';
import { usePagedQuery } from '@/hooks/use-query';
import { account } from '@/lib/account-api';
import { describeDevice } from '@/lib/format';

export function Sessions() {
  const { signOut } = useAuth();
  const toast = useToast();
  // A session, or 'all'.
  const [revoking, setRevoking] = useState(null);
  const sessions = usePagedQuery('sessions', (page, options) =>
    account.sessions.list({ status: 'ACTIVE', ...page }, options),
  );
  const isAll = revoking === 'all';
  return (
    <Panel
      title="Active sessions"
      description="Where you are signed in. If you do not recognize one, revoke it and change your password."
      actions={<Button onClick={() => setRevoking('all')}>Revoke all sessions</Button>}
      isFlush
    >
      <DataTable
        query={sessions}
        caption="Active sessions"
        empty={<EmptyState title="No active sessions" />}
        columns={[
          {
            header: 'Device',
            cell: ({ device, isCurrent }) => (
              <MainCell
                title={
                  <span className="flex flex-wrap items-center gap-2">
                    {describeDevice(device)}
                    {isCurrent && <Badge tone="positive">This one</Badge>}
                  </span>
                }
              />
            ),
          },
          { header: 'Signed in', from: 'sm', cell: ({ createdAt }) => <Time value={createdAt} /> },
          { header: 'Last active', cell: ({ lastActivityAt }) => <Time value={lastActivityAt} /> },
          { header: 'Ends', from: 'md', cell: ({ expiresAt }) => <Time value={expiresAt} /> },
          {
            header: 'Actions',
            isHeaderHidden: true,
            cell: (session) =>
              !session.isCurrent && (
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
        title={isAll ? 'Revoke all your sessions?' : 'Revoke this session?'}
        confirmLabel={isAll ? 'Revoke all sessions' : 'Revoke session'}
        onConfirm={async () => {
          if (isAll) {
            await account.sessions.revokeAll();
            await signOut();
          } else {
            await account.sessions.revoke(revoking.id);
            toast('Session revoked');
            sessions.reload();
          }
        }}
      >
        {isAll
          ? 'You are signed out everywhere, here too, and have to sign in again.'
          : 'Whoever uses it is signed out at once.'}
      </ConfirmDialog>
    </Panel>
  );
}
