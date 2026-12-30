'use client';

import { useAuth } from '@/components/dashboard/auth-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/field';
import { PageHeader } from '@/components/ui/page-header';
import { DetailList, Panel } from '@/components/ui/panel';
import { Problem, problemOf } from '@/components/ui/problem';
import { Tabs } from '@/components/ui/tabs';
import { Time } from '@/components/ui/time';
import { useToast } from '@/components/ui/toast';
import { useAction } from '@/hooks/use-action';
import { useFilters } from '@/hooks/use-filters';
import { account } from '@/lib/account-api';
import { PasswordForm } from './password-form';
import { SecondFactor } from './second-factor';
import { Sessions } from './sessions';

export function AccountPage() {
  const [{ tab }, setFilters] = useFilters(['tab']);
  return (
    <>
      <PageHeader
        title="Your account"
        description="For managing IdentityHub. It is the same in all your organizations."
      />
      <Tabs
        label="Your account"
        value={tab || 'profile'}
        onChange={(value) => setFilters({ tab: value === 'profile' ? '' : value })}
        tabs={[
          { value: 'profile', label: 'Profile', content: <Profile /> },
          {
            value: 'security',
            label: 'Security',
            content: (
              <>
                <SecondFactor />
                <PasswordForm />
              </>
            ),
          },
          { value: 'sessions', label: 'Sessions', content: <Sessions /> },
        ]}
      />
    </>
  );
}

function Profile() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const { run, isPending, problem } = useAction(async (form) => {
    setUser(await account.update({ name: form.get('name').trim() || null }));
    toast('Profile saved');
  });
  return (
    <>
      <Panel title="Name">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            run(new FormData(event.currentTarget));
          }}
          className="max-w-xl space-y-5"
        >
          <Problem problem={problem} fields={['name']} />
          <TextField
            label="Name"
            name="name"
            autoComplete="name"
            maxLength={200}
            defaultValue={user.name ?? ''}
            hint="Members of your organizations see it, also in the audit log."
            error={problemOf(problem, 'name')}
          />
          <Button type="submit" variant="primary" isPending={isPending}>
            Save changes
          </Button>
        </form>
      </Panel>
      <Panel title="Details">
        <DetailList
          items={[
            {
              label: 'Email',
              value: (
                <span className="flex flex-wrap items-center gap-2">
                  {user.email}
                  <Badge tone={user.isEmailVerified ? 'positive' : 'warning'} hasDot>
                    {user.isEmailVerified ? 'Verified' : 'Not verified'}
                  </Badge>
                </span>
              ),
            },
            { label: 'Created', value: <Time value={user.createdAt} isExact /> },
          ]}
        />
      </Panel>
    </>
  );
}
