'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CopyValue } from '@/components/ui/copy';
import { ConfirmDialog } from '@/components/ui/dialog';
import { TextField } from '@/components/ui/field';
import { PageHeader } from '@/components/ui/page-header';
import { DetailList, Panel } from '@/components/ui/panel';
import { Problem, problemOf } from '@/components/ui/problem';
import { Time } from '@/components/ui/time';
import { useToast } from '@/components/ui/toast';
import { useAction } from '@/hooks/use-action';

const FIELDS = ['name', 'slug'];

export function OrganizationPage() {
  const { organization, can } = useOrganization();
  return (
    <>
      <PageHeader
        title="Organization settings"
        description={`${organization.name} and everything in it.`}
      />
      <div className="space-y-6">
        {can('organizations:update') && <NameForm />}
        <Panel title="Details">
          <DetailList
            items={[
              {
                label: 'Organization ID',
                value: <CopyValue value={organization.id} label="organization ID" />,
              },
              { label: 'Short name', value: organization.slug },
              { label: 'Status', value: <StatusBadge status={organization.status} /> },
              { label: 'Created', value: <Time value={organization.createdAt} isExact /> },
              {
                label: 'Your roles',
                value: organization.membership.roles.map(({ name }) => name).join(', '),
              },
            ]}
          />
        </Panel>
        {can('organizations:deactivate') && <Deactivation />}
      </div>
    </>
  );
}

function NameForm() {
  const { api, organization, replace } = useOrganization();
  const toast = useToast();
  const { run, isPending, problem } = useAction(async (form) => {
    replace(await api.update({ name: form.get('name').trim(), slug: form.get('slug').trim() }));
    toast('Organization saved');
  });
  return (
    <Panel title="Name">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          run(new FormData(event.currentTarget));
        }}
        className="max-w-md space-y-5"
      >
        <Problem problem={problem} fields={FIELDS} />
        <TextField
          label="Name"
          name="name"
          required
          maxLength={200}
          defaultValue={organization.name}
          hint="End users see it when they sign in."
          error={problemOf(problem, 'name')}
        />
        <TextField
          label="Short name"
          name="slug"
          required
          defaultValue={organization.slug}
          hint="Letters, digits and hyphens, unique in IdentityHub."
          error={problemOf(problem, 'slug')}
        />
        <Button type="submit" variant="primary" isPending={isPending}>
          Save changes
        </Button>
      </form>
    </Panel>
  );
}

function Deactivation() {
  const { api, organization, reload } = useOrganization();
  const router = useRouter();
  const toast = useToast();
  const [isOpen, setIsOpen] = useState(false);
  return (
    <Panel
      title="Deactivate this organization"
      description="Every member loses access, and it can no longer be used. Disable its applications first. This cannot be undone here."
      actions={
        <Button variant="danger" onClick={() => setIsOpen(true)}>
          Deactivate organization
        </Button>
      }
      isFlush
    >
      <ConfirmDialog
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        title={`Deactivate ${organization.name}?`}
        confirmLabel="Deactivate organization"
        typeToConfirm={organization.slug}
        onConfirm={async () => {
          await api.deactivate();
          toast(`${organization.name} deactivated`);
          router.push('/dashboard');
          reload();
        }}
      >
        All members lose access to {organization.name} at once, including you.
      </ConfirmDialog>
    </Panel>
  );
}
