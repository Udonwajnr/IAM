'use client';

import { useState } from 'react';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { Button, TextLink } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Panel } from '@/components/ui/panel';
import { EmptyState } from '@/components/ui/states';
import { DataTable, MainCell } from '@/components/ui/table';
import { Time } from '@/components/ui/time';
import { useToast } from '@/components/ui/toast';
import { describeProvider, nameOf } from '@/lib/format';

const describe = ({ provider }) => describeProvider(provider);

/** The ways in which this person can sign in. */
export function EndUserIdentities({ endUser, onRemoved }) {
  const { api, can } = useOrganization();
  const toast = useToast();
  const [removing, setRemoving] = useState(null);
  return (
    <Panel title="Ways to sign in" isFlush>
      <DataTable
        // They come with the end user, and are few.
        query={{ rows: endUser.identities, page: 1 }}
        caption="Ways to sign in"
        empty={
          <EmptyState title="No way to sign in yet">
            The person has no password, and has not used single sign-on.
          </EmptyState>
        }
        columns={[
          {
            header: 'Method',
            cell: (identity) => (
              <MainCell
                title={
                  identity.ssoConnectionId && can('sso-connections:read') ? (
                    <TextLink href={`/dashboard/security/sso/${identity.ssoConnectionId}`}>
                      {describe(identity)}
                    </TextLink>
                  ) : (
                    describe(identity)
                  )
                }
              >
                {identity.email}
              </MainCell>
            ),
          },
          {
            header: 'Last used',
            cell: ({ lastAuthenticatedAt }) => <Time value={lastAuthenticatedAt} />,
          },
          { header: 'Added', from: 'sm', cell: ({ createdAt }) => <Time value={createdAt} /> },
          {
            header: 'Actions',
            isHeaderHidden: true,
            cell: (identity) =>
              can('end-users:manage-identities') && (
                <div className="flex justify-end">
                  <Button size="sm" onClick={() => setRemoving(identity)}>
                    Remove
                  </Button>
                </div>
              ),
          },
        ]}
      />
      <ConfirmDialog
        isOpen={removing !== null}
        onClose={() => setRemoving(null)}
        title={`Remove this way to sign in from ${nameOf(endUser)}?`}
        confirmLabel="Remove"
        onConfirm={async () => {
          await api.endUsers.removeIdentity(endUser.id, removing.id);
          toast('Way to sign in removed');
          onRemoved();
        }}
      >
        They can no longer sign in with: {removing && describe(removing)}.
        {endUser.identities.length === 1 && ' It is the only one they have.'}
      </ConfirmDialog>
    </Panel>
  );
}
