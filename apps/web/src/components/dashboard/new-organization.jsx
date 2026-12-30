'use client';

import { useAuth } from './auth-provider';
import { Button } from '@/components/ui/button';
import { FormDialog } from '@/components/ui/dialog';
import { TextField } from '@/components/ui/field';
import { Problem, problemOf } from '@/components/ui/problem';
import { useAction } from '@/hooks/use-action';
import { organizations } from '@/lib/account-api';

const create = (form) => {
  const slug = form.get('slug').trim();
  return organizations.create({ name: form.get('name').trim(), ...(slug && { slug }) });
};

const Fields = ({ problem }) => (
  <>
    <TextField
      label="Name"
      name="name"
      required
      maxLength={200}
      autoFocus
      error={problemOf(problem, 'name')}
    />
    <TextField
      label="Short name"
      name="slug"
      isOptional
      hint="Letters, digits and hyphens, unique in IdentityHub. Left empty, it is made from the name."
      error={problemOf(problem, 'slug')}
    />
  </>
);

export function NewOrganizationDialog({ isOpen, onClose, onCreated }) {
  return (
    <FormDialog
      isOpen={isOpen}
      onClose={onClose}
      title="Create an organization"
      description="It has its own applications, end users and members. You become its owner."
      submitLabel="Create organization"
      fields={['name', 'slug']}
      onSubmit={async (form) => onCreated(await create(form))}
    >
      {(problem) => <Fields problem={problem} />}
    </FormDialog>
  );
}

/** For someone who belongs to no organization yet. */
export function FirstOrganization({ onCreated }) {
  const { user, signOut } = useAuth();
  const { run, isPending, problem } = useAction(async (form) => onCreated(await create(form)));
  return (
    <main className="min-h-dvh px-6 pt-8 pb-16 sm:px-12 sm:pt-10">
      <p className="text-xl font-bold [font-stretch:118%]">IdentityHub</p>
      <div className="mt-16 max-w-md">
        <h1 className="text-2xl font-semibold [font-stretch:112%]">
          Create your first organization
        </h1>
        <p className="text-ink-soft mt-2 leading-relaxed">
          An organization holds your applications and the people who sign in to them. If someone
          invited you to theirs, open the link in that invitation instead.
        </p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            run(new FormData(event.currentTarget));
          }}
          className="mt-8 space-y-5"
        >
          <Problem problem={problem} fields={['name', 'slug']} />
          <Fields problem={problem} />
          <Button type="submit" variant="primary" isPending={isPending}>
            Create organization
          </Button>
        </form>
        <p className="text-ink-soft mt-12 flex flex-wrap items-center gap-x-3 text-sm">
          Signed in as {user.email}
          <Button size="sm" variant="quiet" onClick={signOut}>
            Sign out
          </Button>
        </p>
      </div>
    </main>
  );
}
