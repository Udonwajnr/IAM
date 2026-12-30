'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CodeBlock } from '@/components/ui/copy';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { PageHeader } from '@/components/ui/page-header';
import { DetailList, Panel } from '@/components/ui/panel';
import { EmptyState, Loaded } from '@/components/ui/states';
import { DataTable } from '@/components/ui/table';
import { Time } from '@/components/ui/time';
import { useToast } from '@/components/ui/toast';
import { usePagedQuery, useQuery } from '@/hooks/use-query';
import { PolicyForm } from './policy-form';
import { ACTIONS, EFFECTS } from './policy-options';

const TRAIL = [{ href: '/dashboard/security/policies', label: 'Policies' }];

export function PolicyPage({ policyId }) {
  const { api } = useOrganization();
  const policy = useQuery(`policy ${policyId}`, (signal) => api.policies.get(policyId, { signal }));
  if (!policy.data) {
    return (
      <>
        <PageHeader title="Policy" trail={TRAIL} />
        <Panel isFlush>
          <Loaded query={policy} />
        </Panel>
      </>
    );
  }
  return <Policy policy={policy.data} onChanged={policy.setData} />;
}

const isSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function Policy({ policy, onChanged }) {
  const { api, can } = useOrganization();
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(null);
  const close = () => setOpen(null);
  const catalog = useQuery('policy-operations', (signal) => api.policies.operations({ signal }));
  const { id, name, status, activeVersion } = policy;
  const isActive = status === 'ACTIVE';
  const isDraftNew =
    !activeVersion ||
    activeVersion.effect !== policy.effect ||
    !isSame(activeVersion.condition, policy.condition);

  return (
    <>
      <PageHeader
        title={name}
        trail={TRAIL}
        badge={<StatusBadge status={status} />}
        description={policy.description}
        actions={
          <>
            {can('policies:activate') && (!isActive || isDraftNew) && (
              <Button variant="primary" onClick={() => setOpen('activate')}>
                {isActive ? 'Activate changes' : 'Activate'}
              </Button>
            )}
            {can('policies:disable') && isActive && (
              <Button onClick={() => setOpen('disable')}>Disable</Button>
            )}
            {can('policies:delete') && !isActive && (
              <Button variant="danger" onClick={() => setOpen('delete')}>
                Delete
              </Button>
            )}
          </>
        }
      />
      <div className="space-y-6">
        <Panel title="In force">
          <DetailList
            items={[
              { label: 'Controls', value: ACTIONS[policy.action] ?? policy.action },
              {
                label: 'About',
                value:
                  policy.domain === 'CONTROL_PLANE' ? 'Members' : 'End users of an application',
              },
              { label: 'Key', value: policy.key },
              {
                label: 'Version',
                value: isActive
                  ? `${activeVersion.version}, ${EFFECTS[activeVersion.effect]}`
                  : 'None. This policy has no effect at the moment.',
              },
            ]}
          />
          {isActive && isDraftNew && (
            <p className="bg-amber-wash mt-5 rounded-md px-3 py-2.5 text-sm">
              The draft below differs from the version in force. It counts once you activate it.
            </p>
          )}
        </Panel>
        <Panel title="Draft">
          <Loaded query={catalog} lines={8}>
            {(data) => (
              <PolicyForm
                key={policy.revision}
                policy={policy}
                catalog={data}
                submitLabel="Save draft"
                isReadOnly={!can('policies:update')}
                onSubmit={async (body) => {
                  onChanged(await api.policies.update(id, body));
                  toast('Draft saved');
                }}
              />
            )}
          </Loaded>
        </Panel>
        <Versions policy={policy} />
      </div>
      <ConfirmDialog
        isOpen={open === 'activate'}
        onClose={close}
        isDestructive={false}
        title={`Activate ${name}?`}
        confirmLabel="Activate policy"
        onConfirm={async () => {
          onChanged(await api.policies.activate(id, { expectedRevision: policy.revision }));
          toast('Policy activated');
        }}
      >
        The draft decides from the next request on. {EFFECTS[policy.effect]}:{' '}
        {(ACTIONS[policy.action] ?? policy.action).toLowerCase()},{' '}
        {policy.condition === null ? 'always.' : 'when the condition is true.'}
      </ConfirmDialog>
      <ConfirmDialog
        isOpen={open === 'disable'}
        onClose={close}
        title={`Disable ${name}?`}
        confirmLabel="Disable policy"
        onConfirm={async () => {
          onChanged(await api.policies.disable(id));
          toast('Policy disabled');
        }}
      >
        {activeVersion?.effect === 'DENY'
          ? 'What it denies is then allowed again to everyone whose roles include it.'
          : 'What it allows is then refused, unless another policy allows it.'}
      </ConfirmDialog>
      <ConfirmDialog
        isOpen={open === 'delete'}
        onClose={close}
        title={`Delete ${name}?`}
        confirmLabel="Delete policy"
        onConfirm={async () => {
          await api.policies.remove(id);
          toast('Policy deleted');
          router.push('/dashboard/security/policies');
        }}
      >
        It cannot be brought back. The audit log keeps its history.
      </ConfirmDialog>
    </>
  );
}

function Versions({ policy }) {
  const { api } = useOrganization();
  const [shown, setShown] = useState(null);
  const versions = usePagedQuery(
    `versions ${policy.id} ${policy.activeVersion?.version} ${policy.status}`,
    (page, options) => api.policies.listVersions(policy.id, { limit: 10, ...page }, options),
  );
  return (
    <Panel
      title="Versions"
      description="Every rule that was in force. They are never changed."
      isFlush
    >
      <DataTable
        query={versions}
        caption={`Versions of ${policy.name}`}
        empty={<EmptyState title="Never activated" />}
        columns={[
          {
            header: 'Version',
            cell: ({ version }) => (
              <span className="flex items-center gap-2 font-medium">
                {version}
                {policy.status === 'ACTIVE' && policy.activeVersion?.version === version && (
                  <Badge tone="positive">In force</Badge>
                )}
              </span>
            ),
          },
          { header: 'Effect', cell: ({ effect }) => EFFECTS[effect] },
          {
            header: 'First activated',
            from: 'sm',
            cell: ({ createdAt }) => <Time value={createdAt} />,
          },
          {
            header: 'Actions',
            isHeaderHidden: true,
            cell: (version) => (
              <div className="flex justify-end">
                <Button size="sm" onClick={() => setShown(version)}>
                  Show condition
                </Button>
              </div>
            ),
          },
        ]}
      />
      <Dialog
        isOpen={shown !== null}
        onClose={() => setShown(null)}
        title={`Version ${shown?.version}`}
      >
        {shown &&
          (shown.condition === null ? (
            <p className="text-sm">It always applied.</p>
          ) : (
            <CodeBlock code={JSON.stringify(shown.condition, null, 2)} label="condition" />
          ))}
      </Dialog>
    </Panel>
  );
}
