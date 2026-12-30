'use client';

import { UserPlus } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useAuth } from '@/components/dashboard/auth-provider';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CopyValue } from '@/components/ui/copy';
import { Dialog } from '@/components/ui/dialog';
import { FilterBar, FilterSelect } from '@/components/ui/filter-bar';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { SearchField } from '@/components/ui/search-field';
import { EmptyState } from '@/components/ui/states';
import { DataTable, MainCell } from '@/components/ui/table';
import { Tabs } from '@/components/ui/tabs';
import { Time } from '@/components/ui/time';
import { useToast } from '@/components/ui/toast';
import { useFilters } from '@/hooks/use-filters';
import { usePagedQuery } from '@/hooks/use-query';
import { nameOf } from '@/lib/format';
import { InviteDialog } from './invite-dialog';
import { Invitations } from './invitations';

const STATUSES = [
  ['ACTIVE', 'Active'],
  ['SUSPENDED', 'Suspended'],
];

export function MembersPage() {
  const { can } = useOrganization();
  const toast = useToast();
  const [{ tab }, setFilters] = useFilters(['tab']);
  const [isInviting, setIsInviting] = useState(false);
  const [undelivered, setUndelivered] = useState(null);
  // Makes the list of invitations load again.
  const [sent, setSent] = useState(0);

  function onSent(invitation) {
    setSent((count) => count + 1);
    if (invitation.delivered) toast(`Invitation sent to ${invitation.email}`);
    else setUndelivered(invitation);
  }
  const inviteButton = can('invitations:create') && (
    <Button variant="primary" icon={UserPlus} onClick={() => setIsInviting(true)}>
      Invite member
    </Button>
  );

  return (
    <>
      <PageHeader
        title="Members"
        description="People who administer this organization. They are not the end users of your applications."
        actions={inviteButton}
      />
      {can('invitations:read') ? (
        <Tabs
          label="Members and invitations"
          value={tab === 'invitations' ? tab : 'members'}
          onChange={(value) => setFilters({ tab: value === 'members' ? '' : value })}
          tabs={[
            { value: 'members', label: 'Members', content: <MemberTable /> },
            {
              value: 'invitations',
              label: 'Invitations',
              content: <Invitations key={sent} inviteButton={inviteButton} onSent={onSent} />,
            },
          ]}
        />
      ) : (
        <MemberTable />
      )}
      <InviteDialog
        isOpen={isInviting}
        onClose={() => setIsInviting(false)}
        onInvited={(invitation) => {
          onSent(invitation);
          setFilters({ tab: 'invitations' });
        }}
      />
      <UndeliveredDialog invitation={undelivered} onClose={() => setUndelivered(null)} />
    </>
  );
}

/** The API returns the link only in development, where no email is sent. */
function UndeliveredDialog({ invitation, onClose }) {
  return (
    <Dialog
      isOpen={invitation !== null}
      onClose={onClose}
      title="The invitation was not sent by email"
      footer={<Button onClick={onClose}>Close</Button>}
    >
      {invitation && (
        <div className="space-y-3 text-sm leading-relaxed">
          <p>
            The invitation for {invitation.email} exists, but this installation could not deliver
            it.
          </p>
          {invitation.developmentUrl ? (
            <>
              <p>
                It runs in development mode, so here is the link. Whoever has it and owns that
                address can join.
              </p>
              <CopyValue value={invitation.developmentUrl} label="invitation link" />
            </>
          ) : (
            <p>
              Ask whoever operates it to set up email delivery, then choose “Send again” in the list
              of invitations.
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}

function MemberTable() {
  const { api } = useOrganization();
  const { user } = useAuth();
  const [{ search, status }, setFilters] = useFilters(['search', 'status']);
  const members = usePagedQuery(`members ${search} ${status}`, (page, options) =>
    api.members.list({ search, status, ...page }, options),
  );
  return (
    <Panel isFlush>
      <FilterBar>
        <SearchField
          label="Search members"
          value={search}
          onChange={(value) => setFilters({ search: value })}
        />
        <FilterSelect
          label="All statuses"
          value={status}
          onChange={(value) => setFilters({ status: value })}
          options={STATUSES}
        />
      </FilterBar>
      <DataTable
        query={members}
        caption="Members"
        empty={
          <EmptyState title="No members match">Try another name, address or status.</EmptyState>
        }
        columns={[
          {
            header: 'Member',
            cell: (member) => (
              <MainCell
                title={
                  <span className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/dashboard/members/${member.id}`}
                      className="underline-offset-4 hover:underline"
                    >
                      {nameOf(member.user)}
                    </Link>
                    {member.user.id === user.id && <Badge>You</Badge>}
                  </span>
                }
              >
                {member.user.name && member.user.email}
              </MainCell>
            ),
          },
          {
            header: 'Roles',
            cell: ({ roles }) => roles.map(({ name }) => name).join(', '),
          },
          {
            header: 'Status',
            from: 'sm',
            cell: (member) => <StatusBadge status={member.status} />,
          },
          {
            header: 'Joined',
            from: 'md',
            cell: ({ joinedAt }) => <Time value={joinedAt} fallback="Not yet" />,
          },
        ]}
      />
    </Panel>
  );
}
