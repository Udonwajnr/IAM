import { ApiError, send } from './api';

/**
 * The session of the person who uses the dashboard.
 *
 * The access token exists only in the memory of this tab. The refresh token is
 * in a cookie that scripts cannot read, and works once: using it a second time
 * makes the API end the session. So all tabs take turns.
 */
const LOCK = 'identityhub-refresh';
/** When a refresh began. Not a secret. Left behind when the page went away meanwhile. */
const STARTED_KEY = 'identityhub.refresh-started';
/** An interrupted refresh has set the new cookie after this time. */
const INTERRUPTED_MS = 3000;
/** Renewed this long before it expires, so that it does not expire on its way. */
const MARGIN_MS = 30_000;

let current = null;
let refreshing = null;
let stepUp = null;
let onSignedOut = () => {};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function accept(tokens) {
  current = {
    token: tokens.accessToken,
    sessionId: tokens.sessionId,
    expiresAt: Date.now() + tokens.expiresIn * 1000,
  };
}

function withLock(run) {
  // Missing only on pages without https, where this app is not meant to run.
  return navigator.locks ? navigator.locks.request(LOCK, run) : run();
}

/** A reload during a refresh: the browser finishes the request, but nobody sees the answer. */
async function waitForInterrupted() {
  const age = Date.now() - Number(localStorage.getItem(STARTED_KEY) ?? 0);
  if (age >= 0 && age < INTERRUPTED_MS) await wait(INTERRUPTED_MS - age);
}

function refresh() {
  refreshing ??= withLock(async () => {
    await waitForInterrupted();
    localStorage.setItem(STARTED_KEY, String(Date.now()));
    try {
      const before = current?.sessionId;
      const tokens = await send('POST', '/auth/refresh', { body: {}, keepalive: true });
      // Someone signed in with another account in another tab. What is on this
      // page belongs to the first one.
      if (before && before !== tokens.sessionId) {
        window.location.reload();
        await new Promise(() => {});
      }
      accept(tokens);
    } catch (err) {
      if (err.code) current = null;
      throw err;
    } finally {
      localStorage.removeItem(STARTED_KEY);
    }
  }).finally(() => {
    refreshing = null;
  });
  return refreshing;
}

const isSignedOut = (err) => ['INVALID_REFRESH_TOKEN', 'UNAUTHENTICATED'].includes(err.code);

async function getToken({ isRejected = false } = {}) {
  if (isRejected || !current || current.expiresAt - MARGIN_MS < Date.now()) {
    try {
      await refresh();
    } catch (err) {
      if (isSignedOut(err)) onSignedOut();
      throw err;
    }
  }
  return current.token;
}

/** The person closed the dialog that asks for proof. Nothing needs to be shown. */
export const isCancelled = (err) => err.code === 'STEP_UP_CANCELLED';

/**
 * Sends a request as the person who is signed in. Renews the access token when
 * needed, and asks for proof when the API wants one. Both happen before the
 * request has done anything, so it can be sent again.
 */
export async function request(method, path, options = {}) {
  let token = await getToken();
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await send(method, path, { ...options, token });
    } catch (err) {
      if (attempt === 3) throw err;
      if (err.code === 'UNAUTHENTICATED') {
        token = await getToken({ isRejected: true });
      } else if (err.code === 'STEP_UP_REQUIRED' && stepUp) {
        if (!(await stepUp())) throw new ApiError({ code: 'STEP_UP_CANCELLED', message: '' });
        token = await getToken();
      } else {
        throw err;
      }
    }
  }
}

export const session = {
  /** Continues a session of this browser. Rejects when there is none. */
  resume: () => getToken(),
  accept,

  /**
   * @param handlers.onSignedOut The session has ended.
   * @param handlers.stepUp Asks for proof. Resolves to whether it was given.
   * @returns A function that removes them.
   */
  connect(handlers) {
    ({ onSignedOut, stepUp } = handlers);
    return () => {
      onSignedOut = () => {};
      stepUp = null;
    };
  },

  async signOut() {
    try {
      await request('POST', '/auth/logout');
    } catch (err) {
      // Without a session there is nothing to end.
      if (!isSignedOut(err)) throw err;
    }
    current = null;
  },

  /** For tests. */
  reset() {
    current = null;
    refreshing = null;
  },
};
