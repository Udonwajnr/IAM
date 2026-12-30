'use client';

import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useEffectEvent, useState } from 'react';
import { account } from '@/lib/account-api';
import { leaveTo } from '@/lib/navigation';
import { session } from '@/lib/session';
import { FullPageMessage } from './full-page-message';
import { StepUpDialog } from './step-up-dialog';

const AuthContext = createContext(null);

/** The person who is signed in, as `{ user, setUser, signOut }`. */
export const useAuth = () => useContext(AuthContext);

/**
 * Lets only signed-in people see what is inside. The session cookie belongs to
 * the API, so this server cannot check it: the pages it sends contain no data,
 * and the API checks every request for data.
 */
export function AuthProvider({ children }) {
  const router = useRouter();
  const [state, setState] = useState({ user: null, error: null });
  const [attempt, setAttempt] = useState(0);
  const [stepUp, setStepUp] = useState(null);

  const goToSignIn = useEffectEvent(() => {
    const here = window.location.pathname + window.location.search;
    router.replace(
      here === '/dashboard' ? '/sign-in' : `/sign-in?${new URLSearchParams({ returnTo: here })}`,
    );
  });

  useEffect(() => {
    const controller = new AbortController();
    let waiting = null;
    const disconnect = session.connect({
      onSignedOut: () => goToSignIn(),
      // Requests that need proof at the same time share one dialog.
      stepUp() {
        waiting ??= new Promise((resolve) => {
          setStepUp({
            finish(isProved) {
              setStepUp(null);
              waiting = null;
              resolve(isProved);
            },
          });
        });
        return waiting;
      },
    });
    account.get({ signal: controller.signal }).then(
      (user) => setState({ user, error: null }),
      (error) => {
        // Without a code the API could not be reached. Otherwise the way to the
        // sign-in page has begun.
        if (
          !controller.signal.aborted &&
          !['INVALID_REFRESH_TOKEN', 'UNAUTHENTICATED'].includes(error.code)
        ) {
          setState({ user: null, error });
        }
      },
    );
    return () => {
      controller.abort();
      disconnect();
    };
  }, [attempt]);

  const signOut = useCallback(async () => {
    await session.signOut();
    // A full load, so that nothing of this person stays in memory.
    leaveTo('/sign-in');
  }, []);
  const setUser = useCallback((user) => setState({ user, error: null }), []);

  if (state.error) {
    return (
      <FullPageMessage
        title="The dashboard could not be loaded"
        action={{ label: 'Try again', onClick: () => setAttempt((count) => count + 1) }}
      >
        {state.error.message}
      </FullPageMessage>
    );
  }
  if (!state.user) return <FullPageMessage isLoading title="Loading your account" />;
  return (
    <AuthContext value={{ user: state.user, setUser, signOut }}>
      {children}
      {stepUp && <StepUpDialog onFinish={stepUp.finish} />}
    </AuthContext>
  );
}
