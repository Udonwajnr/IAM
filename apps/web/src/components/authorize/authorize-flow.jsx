'use client';

import { useEffect, useRef, useState } from 'react';
import { ERROR_CODES } from '@identityhub/shared';
import { continueInteraction, getInteraction } from '@/lib/api';
import { leaveTo } from '@/lib/navigation';
import { ConsentForm } from './consent-form';
import { MfaForm } from './mfa-form';
import { MfaSetup } from './mfa-setup';
import { Notice, StepHeading } from './parts';
import { describeProblem } from './problems';
import { RecoveryCodes } from './recovery-codes';
import { SignInForm } from './sign-in-form';

/** The current step is out of date after these, so it is loaded again. */
const CHANGES = [
  ERROR_CODES.ACCOUNT_CHANGED,
  ERROR_CODES.SSO_REQUIRED,
  ERROR_CODES.INVALID_MFA_CHALLENGE,
];
/**
 * Leads one person through an authorization request. The API decides every step.
 * This only shows it, and sends back what the person chose.
 */
export function AuthorizeFlow({ requestId }) {
  const [step, setStep] = useState({ step: requestId ? 'LOADING' : 'ENDED' });
  const [problem, setProblem] = useState(null);
  const [isPending, setIsPending] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const headingRef = useRef(null);

  function show(next, title = 'Taking you back to the application') {
    if (next.redirectTo) {
      setStep({ step: 'LEAVING', title });
      leaveTo(next.redirectTo);
    } else {
      setStep(next);
    }
  }

  useEffect(() => {
    if (!requestId) return undefined;
    const controller = new AbortController();
    getInteraction(requestId, { signal: controller.signal })
      .then((next) => !controller.signal.aborted && show(next))
      .catch((err) => {
        if (controller.signal.aborted) return;
        const hasEnded = [ERROR_CODES.NOT_FOUND, ERROR_CODES.VALIDATION_FAILED].includes(err.code);
        setStep({ step: hasEnded ? 'ENDED' : 'FAILED', requestId: err.requestId });
      });
    return () => controller.abort();
  }, [requestId, attempt]);

  // Going back from the identity provider can restore this page as it was left.
  useEffect(() => {
    const reload = (event) => event.persisted && setAttempt((count) => count + 1);
    window.addEventListener('pageshow', reload);
    return () => window.removeEventListener('pageshow', reload);
  }, []);

  // A new step replaces the page, so say so to people who cannot see it.
  useEffect(() => {
    if (step.step !== 'LOADING') headingRef.current?.focus();
  }, [step.step]);

  /** Shows the answer, unless `onAnswer` does something else with it. */
  async function send(action, body, { title, onAnswer } = {}) {
    setIsPending(true);
    setProblem(null);
    try {
      const answer = await continueInteraction(requestId, action, body);
      if (onAnswer) onAnswer(answer);
      else show(answer, title);
    } catch (err) {
      if (err.code === ERROR_CODES.NOT_FOUND) {
        setStep({ step: 'ENDED' });
      } else {
        setProblem(describeProblem(err, body));
        if (CHANGES.includes(err.code)) setAttempt((count) => count + 1);
      }
    } finally {
      setIsPending(false);
    }
  }

  const shared = { ...step, headingRef, isPending, problem, onCancel: () => send('deny') };
  switch (step.step) {
    case 'SIGN_IN':
      return (
        <SignInForm
          {...shared}
          onSignIn={(values) => send('sign-in', values)}
          onSso={(values) =>
            send('sso', values, { title: 'Taking you to your organization’s sign-in' })
          }
        />
      );
    case 'SECOND_FACTOR':
      return step.isEnrollment ? (
        <MfaSetup
          {...shared}
          onStart={() =>
            send('mfa-setup', undefined, {
              onAnswer: (setup) => setStep((current) => ({ ...current, setup })),
            })
          }
          onSubmit={(values) => send('mfa-setup/verify', values)}
        />
      ) : (
        <MfaForm
          {...shared}
          onSubmit={(values) => send('mfa', values)}
          onSwitch={() => setProblem(null)}
        />
      );
    case 'RECOVERY_CODES':
      return <RecoveryCodes {...shared} onContinue={() => send('continue')} />;
    case 'CONSENT':
      return (
        <ConsentForm
          {...shared}
          onSwitchAccount={() => send('sign-out')}
          onApprove={() =>
            send('approve', {
              endUserId: step.account.id,
              scopes: step.scopes.map(({ key }) => key),
            })
          }
        />
      );
    case 'ENDED':
      return (
        <Notice headingRef={headingRef} title="This sign-in has ended">
          It was finished, took longer than 10 minutes, or was started in another browser. Go back
          to the application and sign in from there.
        </Notice>
      );
    case 'FAILED':
      return (
        <Notice
          headingRef={headingRef}
          title="Sign-in could not be loaded"
          requestId={step.requestId}
          action={{
            label: 'Try again',
            onClick: () => {
              setStep({ step: 'LOADING' });
              setAttempt((count) => count + 1);
            },
          }}
        >
          Check your connection and try again.
        </Notice>
      );
    default:
      return (
        <StepHeading headingRef={headingRef} role="status">
          {step.step === 'LEAVING' ? step.title : 'Loading'}
        </StepHeading>
      );
  }
}
