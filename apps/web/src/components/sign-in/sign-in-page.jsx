'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useEffectEvent, useState } from 'react';
import { StepHeading } from '@/components/authorize/parts';
import { toSafePath } from '@/lib/navigation';
import { session } from '@/lib/session';
import { SignInFlow } from './sign-in-flow';

/** @param returnTo The page that needed a session. Only a path of this site counts. */
export function SignInPage({ returnTo }) {
  const router = useRouter();
  const [isKnown, setIsKnown] = useState(false);
  const leave = () => router.replace(toSafePath(returnTo));
  const onResumed = useEffectEvent(leave);

  useEffect(() => {
    let isGone = false;
    session.resume().then(
      () => !isGone && onResumed(),
      // No session, or no answer. Signing in tells which.
      () => !isGone && setIsKnown(true),
    );
    return () => {
      isGone = true;
    };
  }, []);

  if (!isKnown) return <StepHeading role="status">Loading</StepHeading>;
  return (
    <>
      <SignInFlow onSignedIn={leave} />
      <p className="text-ink-soft mt-12 max-w-sm leading-relaxed">
        This is for people who manage IdentityHub. To use an application, sign in from there.
      </p>
    </>
  );
}
