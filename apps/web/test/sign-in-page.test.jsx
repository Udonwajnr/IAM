import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { InvitationPage } from '@/components/sign-in/invitation-page';
import { SignInPage } from '@/components/sign-in/sign-in-page';
import { leaveTo } from '@/lib/navigation';
import { answerWith, forgetEverything, refuse, requestsTo } from './support/api';
import { press, type } from './support/dashboard';
import { currentPath, goTo } from './support/navigation';

jest.mock('next/navigation', () => jest.requireActual('./support/navigation'));
jest.mock('@/lib/navigation', () => ({
  ...jest.requireActual('@/lib/navigation'),
  leaveTo: jest.fn(),
}));

const SIGNED_OUT = { 'POST /auth/refresh': refuse(401, 'INVALID_REFRESH_TOKEN') };
const TOKENS = { accessToken: 'token-1', expiresIn: 900, sessionId: 'session-1' };

async function signInWithPassword() {
  type(await screen.findByLabelText('Email'), 'ada@example.com');
  type(screen.getByLabelText('Password'), 'a long password');
  await press('Sign in');
}

beforeEach(() => {
  forgetEverything();
  leaveTo.mockReset();
  goTo('/sign-in');
});

describe('signing in', () => {
  test('returns to the page that needed it', async () => {
    const requests = answerWith({ ...SIGNED_OUT, 'POST /auth/login': TOKENS });
    render(<SignInPage returnTo="/dashboard/members" />);
    await signInWithPassword();
    await waitFor(() => expect(currentPath()).toBe('/dashboard/members'));
    expect(requestsTo(requests, 'POST /auth/login')[0].body).toMatchObject({
      email: 'ada@example.com',
      password: 'a long password',
    });
  });

  test('never leads to another site', async () => {
    answerWith();
    render(<SignInPage returnTo="//evil.example" />);
    await waitFor(() => expect(currentPath()).toBe('/dashboard'));
  });

  test('a refusal does not tell which part was wrong, and keeps the address', async () => {
    answerWith({ ...SIGNED_OUT, 'POST /auth/login': refuse(401, 'INVALID_CREDENTIALS') });
    render(<SignInPage />);
    await signInWithPassword();
    expect(await screen.findByText(/Email or password is incorrect/)).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveValue('ada@example.com');
    expect(screen.getByLabelText('Password')).toHaveValue('');
  });

  test('asks for the second factor before anything else opens', async () => {
    const requests = answerWith({
      ...SIGNED_OUT,
      'POST /auth/login': { mfa: { step: 'VERIFY', challengeToken: 'challenge' } },
      'POST /auth/mfa/challenge/verify': TOKENS,
    });
    render(<SignInPage />);
    await signInWithPassword();
    const code = await screen.findByLabelText(/code/i);
    expect(currentPath()).toBe('/sign-in');
    type(code, '123456');
    fireEvent.submit(code.form);
    await waitFor(() => expect(currentPath()).toBe('/dashboard'));
    expect(requestsTo(requests, 'POST /auth/mfa/challenge/verify')[0].body).toMatchObject({
      challengeToken: 'challenge',
      totpCode: '123456',
    });
  });
});

describe('an invitation', () => {
  const ACCEPT = 'POST /invitations/invitation-token/accept';

  test('is accepted with the token behind the #, only on request', async () => {
    window.history.replaceState(null, '', '/invitations/accept#token=invitation-token');
    const requests = answerWith({ [ACCEPT]: { id: 'org-7' } });
    render(<InvitationPage />);
    expect(await screen.findByText('ada@example.com')).toBeInTheDocument();
    expect(requestsTo(requests, ACCEPT)).toHaveLength(0);
    await press('Accept invitation');
    await waitFor(() => expect(leaveTo).toHaveBeenCalledWith('/dashboard'));
    expect(requestsTo(requests, ACCEPT)).toHaveLength(1);
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(
      'invitation-token',
    );
  });

  test('without its token is explained', async () => {
    window.history.replaceState(null, '', '/invitations/accept');
    answerWith(SIGNED_OUT);
    render(<InvitationPage />);
    expect(await screen.findByText('This link is not complete')).toBeInTheDocument();
  });
});
