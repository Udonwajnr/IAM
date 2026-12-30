'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AuditEvents } from '@/components/audit/audit-events';
import { useAuth } from '@/components/dashboard/auth-provider';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { StatusBadge } from '@/components/ui/badge';
import { Button, TextLink } from '@/components/ui/button';
import { CopyValue } from '@/components/ui/copy';
import { ConfirmDialog, FormDialog } from '@/components/ui/dialog';
import { PageHeader } from '@/components/ui/page-header';
import { DetailList, Panel } from '@/components/ui/panel';
import { problemOf } from '@/components/ui/problem';
import { Loaded } from '@/components/ui/states';
import { Time } from '@/components/ui/time';
import { useToast } from '@/components/ui/toast';
import { useQuery } from '@/hooks/use-query';
import { nameOf, describeProvider } from '@/lib/format';
import { RoleChoices } from './role-choices';

const TRAIL = [{ href: '/dashboard/members', label: 'Members' }];

export function MemberPage({ membershipId }) {
  const { api } = useOrganization();
  const member = useQuery(`member ${membershipId}`, (signal) =>
    api.members.get(membershipId, { signal }),
  );
  if (!member.data) {
    return (
      <>
        <PageHeader title="Member" trail={TRAIL} />
        <Panel isFlush>
          <Loaded query={member} />
        </Panel>
      </>
    );
  }
  return <Member member={member.data} onChanged={member.setData} />;
}

function Member({ member, onChanged }) {
  const { api, organization, can, reload } = useOrganization();
  const { user } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(null);
  const close = () => setOpen(null);
  const name = nameOf(member.user);
  const isSelf = member.user.id === user.id;
  const isSuspended = member.status === 'SUSPENDED';

  /** One's own roles decide what the dashboard offers. */
  function accept(changed) {
    onChanged(changed);
    if (isSelf) reload();
  }

  return (
    <>
      <PageHeader
        title={name}
        trail={TRAIL}
        badge={<StatusBadge status={member.status} />}
        actions={
          <>
            {can('members:update') && (
              <>
                <Button onClick={() => setOpen('roles')}>Change roles</Button>
                <Button onClick={() => setOpen(isSuspended ? 'reactivate' : 'suspend')}>
                  {isSuspended ? 'Reactivate' : 'Suspend'}
                </Button>
              </>
            )}
            {can('members:remove') && (
              <Button variant="danger" onClick={() => setOpen('remove')}>
                {isSelf ? 'Leave organization' : 'Remove member'}
              </Button>
            )}
          </>
        }
      />
      <div className="space-y-6">
        <Panel title="Membership">
          <DetailList
            items={[
              { label: 'Name', value: member.user.name },
              { label: 'Email', value: member.user.email },
              { label: 'Roles', value: member.roles.map((role) => role.name).join(', ') },
              { label: 'Joined', value: <Time value={member.joinedAt} fallback="Not yet" /> },
              {
                label: 'Membership ID',
                value: <CopyValue value={member.id} label="membership ID" />,
              },
              { label: 'User ID', value: <CopyValue value={member.user.id} label="user ID" /> },
            ]}
          />
        </Panel>
        {can('members:read-account') && <Account membershipId={member.id} />}
        {can('audit-logs:read') && (
          <Panel
            title="Activity here"
            description={`What this member did in ${organization.name}.`}
            actions={
              <TextLink href={`/dashboard/audit-logs?actorId=${member.user.id}`}>
                Open in the audit log
              </TextLink>
            }
            isFlush
          >
            <AuditEvents
              isShort
              caption={`Activity of ${name}`}
              limit={10}
              query={{ actorId: member.user.id }}
            />
          </Panel>
        )}
      </div>

      <FormDialog
        isOpen={open === 'roles'}
        onClose={close}
        title={`Roles of ${name}`}
        description="The change applies at once, also to sessions that are open."
        submitLabel="Save roles"
        fields={['roleIds']}
        onSubmit={async (form) => {
          accept(await api.members.update(member.id, { roleIds: form.getAll('roleIds') }));
          toast('Roles saved');
        }}
      >
        {(problem) => (
          <RoleChoices
            selected={member.roles.map(({ id }) => id)}
            error={problemOf(problem, 'roleIds')}
          />
        )}
      </FormDialog>
      <ConfirmDialog
        isOpen={open === 'suspend'}
        onClose={close}
        title={`Suspend ${name}?`}
        confirmLabel="Suspend member"
        onConfirm={async () => {
          accept(await api.members.update(member.id, { status: 'SUSPENDED' }));
          toast('Member suspended');
        }}
      >
        They lose access to {organization.name} at once and keep their roles for later. Other
        organizations are not affected.
      </ConfirmDialog>
      <ConfirmDialog
        isOpen={open === 'reactivate'}
        onClose={close}
        isDestructive={false}
        title={`Reactivate ${name}?`}
        confirmLabel="Reactivate member"
        onConfirm={async () => {
          accept(await api.members.update(member.id, { status: 'ACTIVE' }));
          toast('Member reactivated');
        }}
      >
        They get their access to {organization.name} back, with the roles they had.
      </ConfirmDialog>
      <ConfirmDialog
        isOpen={open === 'remove'}
        onClose={close}
        title={isSelf ? `Leave ${organization.name}?` : `Remove ${name}?`}
        confirmLabel={isSelf ? 'Leave organization' : 'Remove member'}
        onConfirm={async () => {
          await api.members.remove(member.id);
          toast(isSelf ? `You left ${organization.name}` : 'Member removed');
          router.push(isSelf ? '/dashboard' : '/dashboard/members');
          if (isSelf) reload();
        }}
      >
        {isSelf
          ? 'You lose access at once. Someone has to invite you again if you want to come back.'
          : `They lose access to ${organization.name} at once, and their roles here. Their account and their other organizations stay as they are.`}
      </ConfirmDialog>
    </>
  );
}

function Account({ membershipId }) {
  const { api } = useOrganization();
  const account = useQuery(`account ${membershipId}`, (signal) =>
    api.members.getAccount(membershipId, { signal }),
  );
  return (
    <Panel title="Account" description="Belongs to the person, not to this organization.">
      <Loaded query={account} lines={3}>
        {({ status, isEmailVerified, identityProviders }) => (
          <DetailList
            items={[
              { label: 'Status', value: <StatusBadge status={status} /> },
              { label: 'Email verified', value: isEmailVerified ? 'Yes' : 'No' },
              {
                label: 'Signs in with',
                value: identityProviders.map(describeProvider).join(', ') || 'Nothing yet',
              },
            ]}
          />
        )}
      </Loaded>
    </Panel>
  );
}
