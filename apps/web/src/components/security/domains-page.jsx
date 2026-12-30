'use client';

import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CopyValue } from '@/components/ui/copy';
import { ConfirmDialog, FormDialog } from '@/components/ui/dialog';
import { SelectField, TextField } from '@/components/ui/field';
import { PageHeader } from '@/components/ui/page-header';
import { DetailList, Panel } from '@/components/ui/panel';
import { Problem, problemOf } from '@/components/ui/problem';
import { EmptyState, Loaded } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { useAction } from '@/hooks/use-action';
import { usePagedQuery, useQuery } from '@/hooks/use-query';

export function DomainsPage() {
  const { api, can } = useOrganization();
  const toast = useToast();
  const [isAdding, setIsAdding] = useState(false);
  const canManage = can('domains:manage');
  const domains = usePagedQuery('domains', (page, options) => api.domains.list(page, options));
  const connections = useQuery(can('sso-connections:read') ? 'connections' : null, (signal) =>
    api.ssoConnections.list({ limit: 100 }, { signal }),
  );
  const addButton = canManage && (
    <Button variant="primary" icon={Plus} onClick={() => setIsAdding(true)}>
      Add domain
    </Button>
  );
  return (
    <>
      <PageHeader
        title="Domains"
        description="Email domains that belong to you. People with such an address can be sent to your identity provider, once you have proved that the domain is yours."
        actions={addButton}
      />
      <Loaded query={domains}>
        {({ data }) =>
          data.length === 0 ? (
            <Panel isFlush>
              <EmptyState title="No domains yet" action={addButton}>
                You need to be able to add a DNS record to the domain.
              </EmptyState>
            </Panel>
          ) : (
            <div className="space-y-6">
              {data.map((domain) => (
                <Domain
                  key={domain.id}
                  domain={domain}
                  canManage={canManage}
                  connections={connections.data?.data ?? []}
                  onChanged={domains.reload}
                />
              ))}
              {(domains.goNext || domains.goPrevious) && (
                <div className="flex justify-end gap-2">
                  <Button isPending={!domains.goPrevious} onClick={domains.goPrevious}>
                    Previous
                  </Button>
                  <Button isPending={!domains.goNext} onClick={domains.goNext}>
                    Next
                  </Button>
                </div>
              )}
            </div>
          )
        }
      </Loaded>
      <FormDialog
        isOpen={isAdding}
        onClose={() => setIsAdding(false)}
        title="Add a domain"
        submitLabel="Add domain"
        fields={['domain']}
        onSubmit={async (form) => {
          await api.domains.create(form.get('domain').trim());
          toast('Domain added');
          domains.reload();
        }}
      >
        {(problem) => (
          <TextField
            label="Domain"
            name="domain"
            required
            maxLength={253}
            placeholder="acme.example"
            hint="The part after the @ of the email addresses. Subdomains are separate."
            error={problemOf(problem, 'domain')}
          />
        )}
      </FormDialog>
    </>
  );
}

function Domain({ domain, canManage, connections, onChanged }) {
  const { api } = useOrganization();
  const toast = useToast();
  const [open, setOpen] = useState(null);
  const isVerified = domain.status === 'VERIFIED';
  const linked = connections.find(({ id }) => id === domain.ssoConnectionId);
  const verification = useAction(async () => {
    await api.domains.verify(domain.id);
    toast(`${domain.domain} verified`);
    onChanged();
  });
  const { type, name, value } = domain.verificationRecord;

  return (
    <Panel
      title={
        <span className="flex flex-wrap items-center gap-3">
          <span className="[overflow-wrap:anywhere]">{domain.domain}</span>
          <StatusBadge status={domain.status} />
        </span>
      }
      actions={
        canManage && (
          <>
            {isVerified ? (
              <Button size="sm" onClick={() => setOpen('link')}>
                Choose connection
              </Button>
            ) : (
              <Button
                size="sm"
                variant="primary"
                isPending={verification.isPending}
                onClick={() => verification.run()}
              >
                {verification.isPending ? 'Verifying' : 'Verify domain'}
              </Button>
            )}
            <Button size="sm" onClick={() => setOpen('remove')}>
              Remove
            </Button>
          </>
        )
      }
    >
      <div className="space-y-4">
        <Problem problem={verification.problem} />
        {isVerified ? (
          <p className="text-sm">
            {domain.ssoConnectionId
              ? `People with this domain sign in through ${linked?.name ?? 'a connection'}.`
              : 'Not used yet. Choose the connection that people with this domain sign in through.'}
          </p>
        ) : (
          <>
            <p className="max-w-prose text-sm leading-relaxed">
              Add this record where the domain is managed, then verify it. It can take a while until
              a new record is visible everywhere.
            </p>
            <DetailList
              items={[
                { label: 'Type', value: type },
                { label: 'Name', value: <CopyValue value={name} label="record name" /> },
                { label: 'Value', value: <CopyValue value={value} label="record value" /> },
              ]}
            />
          </>
        )}
      </div>
      <FormDialog
        isOpen={open === 'link'}
        onClose={() => setOpen(null)}
        title={`Connection for ${domain.domain}`}
        submitLabel="Save connection"
        fields={['ssoConnectionId']}
        onSubmit={async (form) => {
          await api.domains.setConnection(domain.id, form.get('ssoConnectionId') || null);
          toast('Connection saved');
          onChanged();
        }}
      >
        {(problem) => (
          <SelectField
            label="Connection"
            name="ssoConnectionId"
            defaultValue={domain.ssoConnectionId ?? ''}
            options={[
              { value: '', label: 'None' },
              ...connections.map((one) => ({ value: one.id, label: one.name })),
            ]}
            error={problemOf(problem, 'ssoConnectionId')}
          />
        )}
      </FormDialog>
      <ConfirmDialog
        isOpen={open === 'remove'}
        onClose={() => setOpen(null)}
        title={`Remove ${domain.domain}?`}
        confirmLabel="Remove domain"
        onConfirm={async () => {
          await api.domains.remove(domain.id);
          toast('Domain removed');
          onChanged();
        }}
      >
        People with this domain are no longer sent to your identity provider. To use it again, you
        have to verify it again.
      </ConfirmDialog>
    </Panel>
  );
}
