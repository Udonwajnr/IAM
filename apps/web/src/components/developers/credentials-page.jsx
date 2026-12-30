'use client';

import Link from 'next/link';
import { useState } from 'react';
import { SecretActions } from '@/components/applications/secret-actions';
import { isPublicType } from '@/components/applications/application-types';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { Button } from '@/components/ui/button';
import { CopyValue } from '@/components/ui/copy';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { EmptyState } from '@/components/ui/states';
import { DataTable, MainCell } from '@/components/ui/table';
import { Time } from '@/components/ui/time';
import { usePagedQuery } from '@/hooks/use-query';

/** The secrets of all applications in one place, to find old and unused ones. */
export function CredentialsPage() {
  const { api, can } = useOrganization();
  // What to do, and with which application.
  const [open, setOpen] = useState(null);
  const applications = usePagedQuery('applications', (page, options) =>
    api.applications.list(page, options),
  );
  const canManage = can('applications:manage-secrets');
  return (
    <>
      <PageHeader
        title="API credentials"
        description="The client ID and secret with which each application proves itself to IdentityHub."
      />
      <Panel isFlush>
        <DataTable
          query={applications}
          caption="API credentials"
          empty={
            <EmptyState
              title="No applications yet"
              action={
                can('applications:create') && (
                  <Button variant="primary" href="/dashboard/applications/new">
                    Create application
                  </Button>
                )
              }
            >
              Credentials belong to an application, so create one first.
            </EmptyState>
          }
          columns={[
            {
              header: 'Application',
              cell: ({ id, name, clientId }) => (
                <MainCell
                  title={
                    <Link
                      href={`/dashboard/applications/${id}`}
                      className="underline-offset-4 hover:underline"
                    >
                      {name}
                    </Link>
                  }
                >
                  <CopyValue value={clientId} label={`client ID of ${name}`} />
                </MainCell>
              ),
            },
            {
              header: 'Client secret',
              from: 'sm',
              cell: (application) => <SecretState application={application} />,
            },
            {
              header: 'Last used',
              from: 'md',
              cell: ({ hasClientSecret, clientSecretLastUsedAt }) =>
                hasClientSecret && <Time value={clientSecretLastUsedAt} fallback="Not yet" />,
            },
            {
              header: 'Actions',
              isHeaderHidden: true,
              cell: (application) =>
                canManage &&
                !isPublicType(application.applicationType) && (
                  <div className="flex justify-end gap-2">
                    {application.hasClientSecret ? (
                      <>
                        <Button
                          size="sm"
                          onClick={() => setOpen({ action: 'rotate', application })}
                          aria-label={`Rotate the secret of ${application.name}`}
                        >
                          Rotate
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => setOpen({ action: 'remove', application })}
                          aria-label={`Remove the secret of ${application.name}`}
                        >
                          Remove
                        </Button>
                      </>
                    ) : (
                      <Button
                        size="sm"
                        onClick={() => setOpen({ action: 'create', application })}
                        aria-label={`Create a secret for ${application.name}`}
                      >
                        Create secret
                      </Button>
                    )}
                  </div>
                ),
            },
          ]}
        />
      </Panel>
      {open && (
        <SecretActions
          application={open.application}
          action={open.action}
          // Stays for the dialog that shows the new secret.
          onClose={() => setOpen({ ...open, action: null })}
          onChanged={applications.reload}
        />
      )}
    </>
  );
}

function SecretState({ application }) {
  if (isPublicType(application.applicationType)) {
    return <span className="text-ink-soft">Not needed (PKCE only)</span>;
  }
  if (!application.hasClientSecret) return <span className="text-ink-soft">None</span>;
  return (
    <>
      Created <Time value={application.clientSecretCreatedAt} />
      {application.previousClientSecretExpiresAt && (
        <span className="text-ink-soft block text-[0.8125rem]">
          The one before works until{' '}
          <Time value={application.previousClientSecretExpiresAt} isExact />
        </span>
      )}
    </>
  );
}
