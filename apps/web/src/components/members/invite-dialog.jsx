'use client';

import { useOrganization } from '@/components/dashboard/organization-provider';
import { FormDialog } from '@/components/ui/dialog';
import { TextField } from '@/components/ui/field';
import { problemOf } from '@/components/ui/problem';
import { RoleChoices } from './role-choices';

/** @param onInvited Gets the invitation, which says whether it was delivered. */
export function InviteDialog({ isOpen, onClose, onInvited }) {
  const { api, organization } = useOrganization();
  return (
    <FormDialog
      isOpen={isOpen}
      onClose={onClose}
      title={`Invite someone to ${organization.name}`}
      description="Members administer this organization. People who only sign in to your applications are end users, and are not invited here."
      submitLabel="Send invitation"
      fields={['email', 'roleIds']}
      onSubmit={async (form) =>
        onInvited(
          await api.invitations.create({
            email: form.get('email').trim(),
            roleIds: form.getAll('roleIds'),
          }),
        )
      }
    >
      {(problem) => (
        <>
          <TextField
            label="Email"
            name="email"
            type="email"
            required
            maxLength={254}
            hint="They need an IdentityHub account with this address to accept."
            error={problemOf(problem, 'email')}
          />
          <RoleChoices error={problemOf(problem, 'roleIds')} />
        </>
      )}
    </FormDialog>
  );
}
