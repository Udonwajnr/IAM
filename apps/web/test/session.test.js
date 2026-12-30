import { ApiError } from '@/lib/api';
import { isCancelled, request, session } from '@/lib/session';
import { answerWith, forgetEverything, refuse, requestsTo } from './support/api';

const DATA = 'GET /things';
const tokens = (number, more) => ({
  accessToken: `token-${number}`,
  expiresIn: 900,
  sessionId: 'session-1',
  ...more,
});
/** A new token for every refresh. */
const refreshes = (more) => {
  let count = 0;
  return () => tokens((count += 1), more);
};

beforeEach(forgetEverything);

test('refreshes once for several requests at the same time', async () => {
  const requests = answerWith({ 'POST /auth/refresh': refreshes(), [DATA]: { ok: true } });
  await Promise.all([request('GET', '/things'), request('GET', '/things'), session.resume()]);
  expect(requestsTo(requests, 'POST /auth/refresh')).toHaveLength(1);
  expect(requestsTo(requests, DATA).map(({ token }) => token)).toEqual(['token-1', 'token-1']);
});

test('renews a token that is about to expire', async () => {
  const requests = answerWith({
    'POST /auth/refresh': refreshes({ expiresIn: 20 }),
    [DATA]: { ok: true },
  });
  await request('GET', '/things');
  await request('GET', '/things');
  expect(requestsTo(requests, DATA).map(({ token }) => token)).toEqual(['token-1', 'token-2']);
});

test('renews a refused token and sends the request again', async () => {
  const requests = answerWith({
    'POST /auth/refresh': refreshes(),
    [DATA]: ({ token }) =>
      token === 'token-1' ? refuse(401, 'UNAUTHENTICATED') : { fromSecond: true },
  });
  await expect(request('GET', '/things')).resolves.toEqual({ fromSecond: true });
  expect(requestsTo(requests, DATA)).toHaveLength(2);
});

test('gives up when new tokens are refused too', async () => {
  const requests = answerWith({
    'POST /auth/refresh': refreshes(),
    [DATA]: refuse(401, 'UNAUTHENTICATED'),
  });
  await expect(request('GET', '/things')).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  expect(requestsTo(requests, DATA)).toHaveLength(3);
});

test('says when the session has ended, but not when the API is unreachable', async () => {
  const onSignedOut = jest.fn();
  const disconnect = session.connect({ onSignedOut, stepUp: null });
  global.fetch = jest.fn().mockRejectedValue(new TypeError('offline'));
  await expect(request('GET', '/things')).rejects.toMatchObject({ code: null });
  expect(onSignedOut).not.toHaveBeenCalled();

  answerWith({ 'POST /auth/refresh': refuse(401, 'INVALID_REFRESH_TOKEN') });
  await expect(request('GET', '/things')).rejects.toBeInstanceOf(ApiError);
  expect(onSignedOut).toHaveBeenCalledTimes(1);
  disconnect();
});

describe('when the API wants proof', () => {
  const answers = () => {
    let isProved = false;
    return {
      prove: () => {
        isProved = true;
      },
      api: {
        'POST /auth/refresh': refreshes(),
        'POST /things': () => (isProved ? { done: true } : refuse(403, 'STEP_UP_REQUIRED')),
      },
    };
  };

  test('asks for it, then sends the same request again', async () => {
    const { api, prove } = answers();
    const requests = answerWith(api);
    const stepUp = jest.fn(async () => {
      prove();
      return true;
    });
    const disconnect = session.connect({ onSignedOut() {}, stepUp });
    await expect(request('POST', '/things', { body: { a: 1 } })).resolves.toEqual({ done: true });
    expect(stepUp).toHaveBeenCalledTimes(1);
    expect(requestsTo(requests, 'POST /things').map(({ body }) => body)).toEqual([
      { a: 1 },
      { a: 1 },
    ]);
    disconnect();
  });

  test('stops when the person does not want to', async () => {
    const requests = answerWith(answers().api);
    const disconnect = session.connect({ onSignedOut() {}, stepUp: async () => false });
    const error = await request('POST', '/things').catch((err) => err);
    expect(isCancelled(error)).toBe(true);
    expect(requestsTo(requests, 'POST /things')).toHaveLength(1);
    disconnect();
  });
});

test('keeps no token in the storage of the browser', async () => {
  answerWith({ 'POST /auth/refresh': refreshes(), [DATA]: { ok: true } });
  await request('GET', '/things');
  expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('token');
});

test('waits for a refresh that a reload interrupted', async () => {
  jest.useFakeTimers();
  try {
    localStorage.setItem('identityhub.refresh-started', String(Date.now() - 1000));
    const requests = answerWith({ 'POST /auth/refresh': refreshes() });
    const resumed = session.resume();
    await jest.advanceTimersByTimeAsync(1900);
    expect(requests).toHaveLength(0);
    await jest.advanceTimersByTimeAsync(200);
    await resumed;
    expect(requests).toHaveLength(1);
  } finally {
    jest.useRealTimers();
  }
});
