'use client';

import { useEffect, useRef, useState } from 'react';
import { ERROR_CODES } from '@identityhub/shared';
import { MfaForm } from '@/components/authorize/mfa-form';
import { MfaSetup } from '@/components/authorize/mfa-setup';
import { StepHeading } from '@/components/authorize/parts';
import { describeProblem } from '@/components/authorize/problems';
import { RecoveryCodes } from '@/components/authorize/recovery-codes';
import { SignInForm } from '@/components/authorize/sign-in-form';
import { signIn } from '@/lib/account-api';
import { ApiError } from '@/lib/api';

/** The forms were made for applications of organizations. Here it is about IdentityHub. */
const SELF = { name: 'IdentityHub' };
const NO_SSO = { providerName: null, isByEmail: false, problem: null };

/**
 * Signs a member in: password, then a second factor when there is one.
 *
 * @param onSignedIn Called when the session exists and everything is read.
 */
export function SignInFlow({ onSignedIn }) {
  // `mfa` is the challenge of the API, which stays in memory.
  const [state, setState] = useState({ step: 'PASSWORD' });
  const [problem, setProblem] = useState(null);
  const [isPending, setIsPending] = useState(false);
  const headingRef = useRef(null);

  useEffect(() => {
    if (state.step !== 'PASSWORD') headingRef.current?.focus();
  }, [state.step]);

  function show({ mfa, recoveryCodes }) {
    if (mfa) setState({ step: mfa.step, challengeToken: mfa.challengeToken });
    else if (recoveryCodes) setState({ step: 'RECOVERY_CODES', recoveryCodes });
    else {
      setState({ step: 'DONE' });
      onSignedIn();
    }
  }

  async function send(run, body, onAnswer = show) {
    setIsPending(true);
    setProblem(null);
    try {
      onAnswer(await run());
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      setProblem(describeProblem(err, body));
      if (err.code === ERROR_CODES.INVALID_MFA_CHALLENGE) setState({ step: 'PASSWORD' });
    } finally {
      setIsPending(false);
    }
  }

  const { step, challengeToken } = state;
  const shared = {
    application: SELF,
    organization: SELF,
    headingRef,
    isPending,
    problem,
  };
  const cancel = () => {
    setProblem(null);
    setState({ step: 'PASSWORD' });
  };
  switch (step) {
    case 'PASSWORD':
      return (
        <SignInForm
          {...shared}
          isPasswordAllowed
          sso={NO_SSO}
          onSignIn={(values) => send(() => signIn.start(values), values)}
        />
      );
    case 'VERIFY':
      return (
        <MfaForm
          {...shared}
          onSubmit={(values) => send(() => signIn.verify(challengeToken, values), values)}
          onSwitch={() => setProblem(null)}
          onCancel={cancel}
        />
      );
    case 'ENROLL':
      return (
        <MfaSetup
          {...shared}
          setup={state.setup}
          onStart={() =>
            send(
              () => signIn.setUp(challengeToken),
              undefined,
              (setup) => setState((current) => ({ ...current, setup })),
            )
          }
          onSubmit={(values) => send(() => signIn.verifySetup(challengeToken, values), values)}
          onCancel={cancel}
        />
      );
    case 'RECOVERY_CODES':
      return (
        <RecoveryCodes
          {...shared}
          recoveryCodes={state.recoveryCodes}
          onContinue={() => show({})}
        />
      );
    default:
      return (
        <StepHeading headingRef={headingRef} role="status">
          Signed in
        </StepHeading>
      );
  }
}
