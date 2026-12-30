'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AuditEvents } from '@/components/audit/audit-events';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { StatusBadge } from '@/components/ui/badge';
import { Button, TextLink } from '@/components/ui/button';
import { CodeBlock, CopyValue } from '@/components/ui/copy';
import { ConfirmDialog } from '@/components/ui/dialog';
import { PageHeader } from '@/components/ui/page-header';
import { DetailList, Panel } from '@/components/ui/panel';
import { Loaded } from '@/components/ui/states';
import { Tabs } from '@/components/ui/tabs';
import { Time } from '@/components/ui/time';
import { useToast } from '@/components/ui/toast';
import { useFilters } from '@/hooks/use-filters';
import { useQuery } from '@/hooks/use-query';
import { nameOf } from '@/lib/format';
import { EndUserConsents } from './end-user-consents';
import { EndUserDialog } from './end-user-dialog';
import { EndUserIdentities } from './end-user-identities';
import { EndUserRoles } from './end-user-roles';
import { EndUserSessions } from './end-user-sessions';

const TRAIL = [{ href: '/dashboard/users', label: 'End users' }];

export function EndUserPage({ endUserId }) {
  const { api } = useOrganization();
  const endUser = useQuery(`end-user ${endUserId}`, (signal) =>
    api.endUsers.get(endUserId, { signal }),
  );
  if (!endUser.data) {
    return (
      <>
        <PageHeader title="End user" trail={TRAIL} />
        <Panel isFlush>
          <Loaded query={endUser} />
        </Panel>
      </>
    );
  }
  return <EndUser endUser={endUser.data} onChanged={endUser.setData} onReload={endUser.reload} />;
}

function EndUser({ endUser, onChanged, onReload }) {
  const { can } = useOrganization();
  const [{ tab }, setFilters] = useFilters(['tab']);
  const name = nameOf(endUser);
  const tabs = [
    {
      value: 'profile',
      label: 'Profile',
      content: (
        <>
          <Profile endUser={endUser} />
          <EndUserIdentities endUser={endUser} onRemoved={onReload} />
          <SecondFactor endUser={endUser} onReset={onReload} />
        </>
      ),
    },
    { value: 'sessions', label: 'Sessions', content: <EndUserSessions endUser={endUser} /> },
    ...(can('application-roles:read') && can('applications:read')
      ? [{ value: 'roles', label: 'Roles', content: <EndUserRoles endUser={endUser} /> }]
      : []),
    { value: 'consents', label: 'Consents', content: <EndUserConsents endUser={endUser} /> },
    ...(can('audit-logs:read')
      ? [{ value: 'activity', label: 'Activity', content: <Activity endUser={endUser} /> }]
      : []),
  ];
  return (
    <>
      <PageHeader
        title={name}
        trail={TRAIL}
        badge={<StatusBadge status={endUser.status} />}
        description={endUser.name ? endUser.email : undefined}
        actions={<Actions endUser={endUser} onChanged={onChanged} />}
      />
      <Tabs
        label={`About ${name}`}
        value={tabs.some(({ value }) => value === tab) ? tab : 'profile'}
        onChange={(value) => setFilters({ tab: value === 'profile' ? '' : value })}
        tabs={tabs}
      />
    </>
  );
}

function Actions({ endUser, onChanged }) {
  const { api, can } = useOrganization();
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(null);
  const close = () => setOpen(null);
  const name = nameOf(endUser);
  const isSuspended = endUser.status === 'SUSPENDED';
  return (
    <>
      {can('end-users:update') && <Button onClick={() => setOpen('edit')}>Edit profile</Button>}
      {can('end-users:suspend') && (
        <Button onClick={() => setOpen(isSuspended ? 'reactivate' : 'suspend')}>
          {isSuspended ? 'Reactivate' : 'Suspend'}
        </Button>
      )}
      {can('end-users:delete') && (
        <Button variant="danger" onClick={() => setOpen('deactivate')}>
          Deactivate
        </Button>
      )}
      <EndUserDialog
        endUser={endUser}
        isOpen={open === 'edit'}
        onClose={close}
        onSubmit={(body) => api.endUsers.update(endUser.id, body)}
        onSaved={(changed) => {
          onChanged(changed);
          toast('Profile saved');
        }}
      />
      <ConfirmDialog
        isOpen={open === 'suspend'}
        onClose={close}
        title={`Suspend ${name}?`}
        confirmLabel="Suspend end user"
        onConfirm={async () => {
          onChanged(await api.endUsers.suspend(endUser.id));
          toast('End user suspended');
        }}
      >
        They are signed out of all your applications and cannot sign in until you reactivate them.
      </ConfirmDialog>
      <ConfirmDialog
        isOpen={open === 'reactivate'}
        onClose={close}
        isDestructive={false}
        title={`Reactivate ${name}?`}
        confirmLabel="Reactivate end user"
        onConfirm={async () => {
          onChanged(await api.endUsers.reactivate(endUser.id));
          toast('End user reactivated');
        }}
      >
        They can sign in to your applications again.
      </ConfirmDialog>
      <ConfirmDialog
        isOpen={open === 'deactivate'}
        onClose={close}
        title={`Deactivate ${name}?`}
        confirmLabel="Deactivate end user"
        typeToConfirm={endUser.email}
        onConfirm={async () => {
          await api.endUsers.remove(endUser.id);
          toast('End user deactivated');
          router.push('/dashboard/users');
        }}
      >
        They are signed out of all your applications, disappear from the lists, and cannot sign in
        again. This cannot be undone here. Suspend them instead if it is for a while.
      </ConfirmDialog>
    </>
  );
}

function Profile({ endUser }) {
  const { metadata, profile } = endUser;
  return (
    <Panel title="Profile">
      <DetailList
        items={[
          { label: 'Email', value: endUser.email },
          {
            label: 'Email verified',
            value: <Time value={endUser.emailVerifiedAt} fallback="No" />,
          },
          { label: 'Full name', value: endUser.name },
          { label: 'First name', value: endUser.givenName },
          { label: 'Last name', value: endUser.familyName },
          { label: 'Username', value: endUser.username },
          { label: 'Phone number', value: endUser.phoneNumber },
          { label: 'Language', value: profile.locale },
          { label: 'Time zone', value: profile.zoneinfo },
          { label: 'Created', value: <Time value={endUser.createdAt} isExact /> },
          {
            label: 'End user ID',
            value: <CopyValue value={endUser.id} label="end user ID" />,
          },
          ...(Object.keys(metadata).length > 0
            ? [
                {
                  label: 'Metadata',
                  value: <CodeBlock code={JSON.stringify(metadata, null, 2)} label="metadata" />,
                },
              ]
            : []),
        ]}
      />
    </Panel>
  );
}

function SecondFactor({ endUser, onReset }) {
  const { api, can } = useOrganization();
  const toast = useToast();
  const [isOpen, setIsOpen] = useState(false);
  return (
    <Panel
      title="Second factor"
      actions={
        can('end-users:reset-mfa') &&
        endUser.hasSecondFactor && <Button onClick={() => setIsOpen(true)}>Reset</Button>
      }
    >
      <p className="text-sm">
        {endUser.hasSecondFactor
          ? 'An authenticator app is set up.'
          : 'Not set up. The person does this when signing in, if it is required.'}
      </p>
      <ConfirmDialog
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        title={`Reset the second factor of ${nameOf(endUser)}?`}
        confirmLabel="Reset second factor"
        onConfirm={async () => {
          await api.endUsers.resetMfa(endUser.id);
          toast('Second factor reset');
          onReset();
        }}
      >
        Their authenticator app and recovery codes stop working, and they are signed out everywhere.
        First make sure in another way that the request really comes from them: someone who knows
        only the password would ask for the same.
      </ConfirmDialog>
    </Panel>
  );
}

function Activity({ endUser }) {
  const [isAbout, setIsAbout] = useState(false);
  const filter = isAbout ? { resourceId: endUser.id } : { actorId: endUser.id };
  return (
    <Panel
      title={isAbout ? 'What happened to this account' : 'What this person did'}
      description={
        isAbout
          ? 'Changes by administrators, and failed attempts to sign in to it.'
          : 'Sign-ins, consents and changes to their own account.'
      }
      actions={
        <>
          <Button onClick={() => setIsAbout(!isAbout)}>
            {isAbout ? 'Show what they did' : 'Show what happened to them'}
          </Button>
          <span className="self-center text-sm">
            <TextLink href={`/dashboard/audit-logs?${new URLSearchParams(filter)}`}>
              Open in the audit log
            </TextLink>
          </span>
        </>
      }
      isFlush
    >
      <AuditEvents caption={`Activity of ${nameOf(endUser)}`} query={filter} />
    </Panel>
  );
}
