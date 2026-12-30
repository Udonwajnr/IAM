'use client';

import { useState } from 'react';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Panel } from '@/components/ui/panel';
import { EmptyState } from '@/components/ui/states';
import { DataTable, MainCell } from '@/components/ui/table';
import { Time } from '@/components/ui/time';
import { useToast } from '@/components/ui/toast';
import { usePagedQuery } from '@/hooks/use-query';
import { nameOf } from '@/lib/format';

/** What this person allowed applications to do. */
export function EndUserConsents({ endUser }) {
  const { api, can } = useOrganization();
  const toast = useToast();
  const [revoking, setRevoking] = useState(null);
  const consents = usePagedQuery(`consents ${endUser.id}`, (page, options) =>
    api.endUsers.listConsents(endUser.id, page, options),
  );
  return (
    <Panel title="Consents" description="What this person allowed applications to do." isFlush>
      <DataTable
        query={consents}
        caption={`Consents of ${nameOf(endUser)}`}
        empty={
          <EmptyState title="No consents">
            People are asked the first time an application wants something.
          </EmptyState>
        }
        columns={[
          {
            header: 'Application',
            cell: ({ application, scopes }) => (
              <MainCell title={application.name}>
                {scopes.map(({ description }) => description).join(', ')}
              </MainCell>
            ),
          },
          { header: 'Given', from: 'sm', cell: ({ grantedAt }) => <Time value={grantedAt} /> },
          {
            header: 'Status',
            cell: ({ revokedAt }) => <StatusBadge status={revokedAt ? 'REVOKED' : 'ACTIVE'} />,
          },
          {
            header: 'Actions',
            isHeaderHidden: true,
            cell: (consent) =>
              can('end-users:manage-consents') &&
              !consent.revokedAt && (
                <div className="flex justify-end">
                  <Button size="sm" onClick={() => setRevoking(consent)}>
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
        title={`Revoke the consent for ${revoking?.application.name}?`}
        confirmLabel="Revoke consent"
        onConfirm={async () => {
          await api.endUsers.revokeConsent(endUser.id, revoking.id);
          toast('Consent revoked');
          consents.reload();
        }}
      >
        Its tokens for {nameOf(endUser)} stop working. The person is asked again at the next
        sign-in.
      </ConfirmDialog>
    </Panel>
  );
}
