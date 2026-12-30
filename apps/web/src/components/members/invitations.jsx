'use client';

import { Ellipsis } from 'lucide-react';
import { useState } from 'react';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { StatusBadge } from '@/components/ui/badge';
import { IconButton } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { FilterBar, FilterSelect } from '@/components/ui/filter-bar';
import { Menu, MenuItem } from '@/components/ui/menu';
import { Panel } from '@/components/ui/panel';
import { EmptyState } from '@/components/ui/states';
import { DataTable, MainCell } from '@/components/ui/table';
import { Time } from '@/components/ui/time';
import { useToast } from '@/components/ui/toast';
import { usePagedQuery } from '@/hooks/use-query';

const STATUSES = [
  ['PENDING', 'Pending'],
  ['ACCEPTED', 'Accepted'],
  ['EXPIRED', 'Expired'],
  ['REVOKED', 'Revoked'],
];

export function Invitations({ inviteButton, onSent }) {
  const { api, can } = useOrganization();
  const toast = useToast();
  const [status, setStatus] = useState('PENDING');
  const [confirming, setConfirming] = useState(null);
  const invitations = usePagedQuery(`invitations ${status}`, (page, options) =>
    api.invitations.list({ status, ...page }, options),
  );
  const close = () => setConfirming(null);

  return (
    <Panel isFlush>
      <FilterBar>
        <FilterSelect
          label="All invitations"
          value={status}
          onChange={setStatus}
          options={STATUSES}
        />
      </FilterBar>
      <DataTable
        query={invitations}
        caption="Invitations"
        empty={
          <EmptyState
            title={status === 'PENDING' ? 'No pending invitations' : 'No invitations here'}
            action={inviteButton}
          >
            An invitation lets someone join this organization as a member.
          </EmptyState>
        }
        columns={[
          {
            header: 'Email',
            cell: ({ email, roles }) => (
              <MainCell title={email}>{roles.map(({ name }) => name).join(', ')}</MainCell>
            ),
          },
          { header: 'Status', cell: (invitation) => <StatusBadge status={invitation.status} /> },
          {
            header: 'Invited by',
            from: 'lg',
            cell: ({ invitedBy }) => invitedBy.name ?? 'A member',
          },
          { header: 'Sent', from: 'md', cell: ({ lastSentAt }) => <Time value={lastSentAt} /> },
          { header: 'Expires', from: 'md', cell: ({ expiresAt }) => <Time value={expiresAt} /> },
          {
            header: 'Actions',
            isHeaderHidden: true,
            cell: (invitation) => {
              const canResend =
                can('invitations:create') && ['PENDING', 'EXPIRED'].includes(invitation.status);
              const canRevoke = can('invitations:revoke') && invitation.status === 'PENDING';
              if (!canResend && !canRevoke) return null;
              return (
                <div className="flex justify-end">
                  <Menu
                    trigger={
                      <IconButton icon={Ellipsis} label={`Actions for ${invitation.email}`} />
                    }
                  >
                    {canResend && (
                      <MenuItem onSelect={() => setConfirming({ kind: 'resend', invitation })}>
                        Send again
                      </MenuItem>
                    )}
                    {canRevoke && (
                      <MenuItem
                        isDestructive
                        onSelect={() => setConfirming({ kind: 'revoke', invitation })}
                      >
                        Revoke invitation
                      </MenuItem>
                    )}
                  </Menu>
                </div>
              );
            },
          },
        ]}
      />
      <ConfirmDialog
        isOpen={confirming?.kind === 'revoke'}
        onClose={close}
        title={`Revoke the invitation for ${confirming?.invitation.email}?`}
        confirmLabel="Revoke invitation"
        onConfirm={async () => {
          await api.invitations.revoke(confirming.invitation.id);
          toast('Invitation revoked');
          invitations.reload();
        }}
      >
        The link in it stops working. You can invite them again later.
      </ConfirmDialog>
      <ConfirmDialog
        isOpen={confirming?.kind === 'resend'}
        onClose={close}
        isDestructive={false}
        title={`Send the invitation to ${confirming?.invitation.email} again?`}
        confirmLabel="Send again"
        onConfirm={async () => {
          onSent(await api.invitations.resend(confirming.invitation.id));
          invitations.reload();
        }}
      >
        They get a new link, and the one before stops working.
      </ConfirmDialog>
    </Panel>
  );
}
