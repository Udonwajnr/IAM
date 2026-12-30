'use client';

import { useRef, useState } from 'react';
import { useAuth } from '@/components/dashboard/auth-provider';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/field';
import { Panel } from '@/components/ui/panel';
import { Problem, problemOf } from '@/components/ui/problem';
import { useToast } from '@/components/ui/toast';
import { useAction } from '@/hooks/use-action';
import { account } from '@/lib/account-api';

export function PasswordForm() {
  const { user } = useAuth();
  const toast = useToast();
  const formRef = useRef(null);
  const [isDifferent, setIsDifferent] = useState(false);
  const { run, isPending, problem } = useAction(async (form) => {
    await account.changePassword({
      currentPassword: form.get('currentPassword'),
      newPassword: form.get('newPassword'),
    });
    formRef.current?.reset();
    toast('Password changed');
  });
  return (
    <Panel title="Password" description="Changing it signs you out everywhere except here.">
      <form
        ref={formRef}
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const differs = form.get('newPassword') !== form.get('repeated');
          setIsDifferent(differs);
          if (!differs) run(form);
        }}
        className="max-w-xl space-y-5"
      >
        <Problem problem={problem} fields={['currentPassword', 'newPassword']} />
        {/* Tells password managers whose password this is. */}
        <input type="hidden" name="username" autoComplete="username" value={user.email} />
        <TextField
          label="Current password"
          name="currentPassword"
          type="password"
          autoComplete="current-password"
          required
          error={problemOf(problem, 'currentPassword')}
        />
        <TextField
          label="New password"
          name="newPassword"
          type="password"
          autoComplete="new-password"
          required
          hint="Several words are easier to remember than special characters, and safer."
          error={problemOf(problem, 'newPassword')}
        />
        <TextField
          label="New password again"
          name="repeated"
          type="password"
          autoComplete="new-password"
          required
          error={isDifferent ? 'This is not the same as above' : undefined}
        />
        <Button type="submit" variant="primary" isPending={isPending}>
          Change password
        </Button>
      </form>
    </Panel>
  );
}
