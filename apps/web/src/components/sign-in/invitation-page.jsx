'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { Button, LinkButton, Notice, Problem, StepHeading } from '@/components/authorize/parts';
import { storeChoice } from '@/components/dashboard/organization-provider';
import { useAction } from '@/hooks/use-action';
import { account } from '@/lib/account-api';
import { leaveTo } from '@/lib/navigation';
import { session } from '@/lib/session';
import { SignInFlow } from './sign-in-flow';

const noChanges = () => () => {};

/** The token is behind the `#`, which browsers send to no server. */
const readToken = () => new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '';

export function InvitationPage() {
  // Null on the server, which cannot know it.
  const token = useSyncExternalStore(noChanges, readToken, () => null);
  const [state, setState] = useState({ step: 'LOADING' });

  const loadAccount = () =>
    account.get().then(
      (user) => setState({ step: 'ACCEPT', user }),
      () => setState({ step: 'SIGN_IN' }),
    );
  useEffect(() => {
    loadAccount();
  }, []);

  if (token === '') {
    return (
      <Notice title="This link is not complete">
        Open the link in the invitation again, or copy all of it into the address bar.
      </Notice>
    );
  }
  if (token === null || state.step === 'LOADING') {
    return <StepHeading role="status">Loading</StepHeading>;
  }
  if (state.step === 'SIGN_IN') {
    return (
      <>
        <p className="mb-8 border-l-4 border-engrave-teal bg-white px-4 py-3">
          You were invited to an organization. Sign in with the email address that the invitation
          was sent to.
        </p>
        <SignInFlow onSignedIn={loadAccount} />
      </>
    );
  }
  return (
    <Accept
      token={token}
      user={state.user}
      onSwitch={async () => {
        await session.signOut();
        setState({ step: 'SIGN_IN' });
      }}
    />
  );
}

function Accept({ token, user, onSwitch }) {
  const accept = useAction(async () => {
    const organization = await account.acceptInvitation(token);
    storeChoice(organization.id);
    leaveTo('/dashboard');
  });
  const change = useAction(onSwitch);
  const problem = accept.problem ?? change.problem;
  const isPending = accept.isPending || change.isPending;
  return (
    <>
      <StepHeading>Accept the invitation?</StepHeading>
      <p className="mt-4 text-lg leading-relaxed [overflow-wrap:anywhere]">
        <span className="text-ink-soft">You join the organization as </span>
        {user.email}
      </p>
      <Problem
        problem={
          problem?.code === 'NOT_FOUND'
            ? { message: 'This invitation is not valid any more. Ask for a new one.' }
            : problem
        }
      />
      <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
        <Button isPrimary isPending={isPending} onClick={() => accept.run()}>
          Accept invitation
        </Button>
        <LinkButton isPending={isPending} onClick={() => change.run()}>
          Use another account
        </LinkButton>
      </div>
    </>
  );
}
