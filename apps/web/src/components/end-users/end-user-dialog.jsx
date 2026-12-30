'use client';

import { FormDialog } from '@/components/ui/dialog';
import { TextField } from '@/components/ui/field';
import { problemOf } from '@/components/ui/problem';

const TEXT_FIELDS = [
  { name: 'name', label: 'Full name', maxLength: 200 },
  { name: 'givenName', label: 'First name', maxLength: 100 },
  { name: 'familyName', label: 'Last name', maxLength: 100 },
  { name: 'username', label: 'Username', maxLength: 64 },
  {
    name: 'phoneNumber',
    label: 'Phone number',
    type: 'tel',
    hint: 'With the country code, such as +31612345678.',
  },
];
const FIELDS = ['email', ...TEXT_FIELDS.map(({ name }) => name)];

/** @param endUser Undefined for a new one. */
export function EndUserDialog({ endUser, isOpen, onClose, onSubmit, onSaved }) {
  return (
    <FormDialog
      isOpen={isOpen}
      onClose={onClose}
      title={endUser ? 'Edit profile' : 'Create an end user'}
      description={
        endUser
          ? undefined
          : 'Creates the account without a password. The person can use single sign-on, if your provider knows them.'
      }
      submitLabel={endUser ? 'Save profile' : 'Create end user'}
      fields={FIELDS}
      onSubmit={async (form) => {
        const body = { email: form.get('email').trim() };
        for (const { name } of TEXT_FIELDS) body[name] = form.get(name).trim() || null;
        onSaved(await onSubmit(body));
      }}
    >
      {(problem) => (
        <>
          <TextField
            label="Email"
            name="email"
            type="email"
            required
            maxLength={254}
            defaultValue={endUser?.email}
            hint={endUser && 'A new address counts as not verified.'}
            error={problemOf(problem, 'email')}
          />
          {TEXT_FIELDS.map(({ name, ...props }) => (
            <TextField
              key={name}
              name={name}
              isOptional
              defaultValue={endUser?.[name] ?? ''}
              error={problemOf(problem, name)}
              {...props}
            />
          ))}
        </>
      )}
    </FormDialog>
  );
}
