import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import AuthorizePage from '@/app/authorize/page';
import { leaveTo } from '@/lib/navigation';

jest.mock('@/lib/navigation', () => ({ leaveTo: jest.fn() }));

const CLIENT = {
  application: { name: 'Orders' },
  organization: { name: 'Acme' },
  redirectUri: 'https://client.example/callback',
};
const NO_SSO = { providerName: null, isByEmail: false, problem: null };
const SIGN_IN = {
  step: 'SIGN_IN',
  ...CLIENT,
  loginHint: null,
  isPasswordAllowed: true,
  sso: NO_SSO,
};
const CONSENT = {
  step: 'CONSENT',
  ...CLIENT,
  account: { id: 'user-1', name: 'Ada', email: 'ada@customer.example' },
  scopes: [
    { key: 'orders:read', description: 'Read your orders' },
    { key: 'orders:write', description: 'Change your orders' },
  ],
};
const DONE = { redirectTo: 'https://client.example/callback?code=abc' };

const ok = (body) => ({ ok: true, json: async () => body });
const refused = (code) => ({
  ok: false,
  json: async () => ({ error: { code, message: 'x', requestId: 'req-1' } }),
});

const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
  leaveTo.mockReset();
});

/** Renders the page with the answers of the API, in order. */
async function open(...answers) {
  global.fetch = jest.fn();
  for (const answer of answers) {
    if (answer instanceof Error) global.fetch.mockRejectedValueOnce(answer);
    else global.fetch.mockResolvedValueOnce(answer);
  }
  render(await AuthorizePage({ searchParams: Promise.resolve({ request: 'request-1' }) }));
}
const button = (name) => screen.findByRole('button', { name });
const lastRequest = () => {
  const [url, { method, body, credentials }] = global.fetch.mock.lastCall;
  return { path: new URL(url).pathname, method, body: body && JSON.parse(body), credentials };
};

async function signIn() {
  fireEvent.change(await screen.findByLabelText('Email'), {
    target: { value: 'ada@customer.example' },
  });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'my password' } });
  fireEvent.click(await button('Sign in'));
}

it('signs in, shows what is asked for, and returns to the application', async () => {
  await open(ok(SIGN_IN), ok(CONSENT), ok(DONE));
  expect(await screen.findByRole('heading', { name: 'Sign in to Orders' })).toHaveFocus();
  expect(screen.getByText('Use your Acme account.')).toBeInTheDocument();
  await signIn();

  expect(
    await screen.findByRole('heading', { name: 'Allow Orders to use your account?' }),
  ).toHaveFocus();
  expect(lastRequest()).toEqual({
    path: '/oauth/interactions/request-1/sign-in',
    method: 'POST',
    body: { email: 'ada@customer.example', password: 'my password' },
    credentials: 'include',
  });
  expect(screen.getByText('Ada (ada@customer.example)', { exact: false })).toBeInTheDocument();
  expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
    'Read your ordersorders:read',
    'Change your ordersorders:write',
  ]);
  expect(screen.getByText(/client\.example/)).toBeInTheDocument();
  expect(leaveTo).not.toHaveBeenCalled();

  fireEvent.click(await button('Allow'));
  await waitFor(() => expect(leaveTo).toHaveBeenCalledWith(DONE.redirectTo));
  expect(lastRequest()).toMatchObject({
    path: '/oauth/interactions/request-1/approve',
    body: { endUserId: 'user-1', scopes: ['orders:read', 'orders:write'] },
  });
});

it('fills in the email address that the application suggested, which can be changed', async () => {
  await open(ok({ ...SIGN_IN, loginHint: 'grace@customer.example' }), ok(CONSENT));
  expect(await screen.findByLabelText('Email')).toHaveValue('grace@customer.example');
  await signIn();
  await button('Allow');
  expect(lastRequest().body.email).toBe('ada@customer.example');
});

it('keeps the email and clears the password after a refusal', async () => {
  await open(ok(SIGN_IN), refused('INVALID_CREDENTIALS'));
  await signIn();
  expect(await screen.findByText('Email or password is incorrect.')).toBeInTheDocument();
  expect(screen.getByLabelText('Email')).toHaveValue('ada@customer.example');
  expect(screen.getByLabelText('Password')).toHaveValue('');
  expect(screen.getByLabelText('Password')).toBeInvalid();
});

it.each([
  ['Don’t allow', 'deny', DONE],
  ['Use another account', 'sign-out', SIGN_IN],
])('offers "%s"', async (name, action, answer) => {
  await open(ok(CONSENT), ok(answer));
  fireEvent.click(await button(name));
  await waitFor(() => expect(lastRequest().path).toMatch(`/request-1/${action}`));
  if (answer === DONE) await waitFor(() => expect(leaveTo).toHaveBeenCalled());
  else expect(await screen.findByLabelText('Password')).toBeInTheDocument();
});

it('sends an approval once', async () => {
  await open(ok(CONSENT));
  global.fetch.mockReturnValue(new Promise(() => {}));
  const allow = await button('Allow');
  fireEvent.click(allow);
  fireEvent.click(allow);
  expect(global.fetch).toHaveBeenCalledTimes(2);
});

it('shows the account again when it changed meanwhile', async () => {
  const account = { id: 'user-2', name: null, email: 'bob@customer.example' };
  await open(ok(CONSENT), refused('ACCOUNT_CHANGED'), ok({ ...CONSENT, account }));
  fireEvent.click(await button('Allow'));
  expect(await screen.findByText('bob@customer.example')).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent(/Check it before you continue/);
  expect(leaveTo).not.toHaveBeenCalled();
});

it('explains that a request has ended', async () => {
  await open(refused('NOT_FOUND'));
  expect(
    await screen.findByRole('heading', { name: 'This sign-in has ended' }),
  ).toBeInTheDocument();
});

it('can try again when the API cannot be reached', async () => {
  await open(new TypeError('Failed to fetch'), ok(SIGN_IN));
  fireEvent.click(await button('Try again'));
  expect(await screen.findByLabelText('Email')).toBeInTheDocument();
});

it('shows a request ID with an unexpected error', async () => {
  await open(ok(CONSENT), refused('INTERNAL_ERROR'));
  fireEvent.click(await button('Allow'));
  expect(await screen.findByText('Request ID: req-1')).toBeInTheDocument();
});

it('does not call the API without a request', async () => {
  global.fetch = jest.fn();
  render(await AuthorizePage({ searchParams: Promise.resolve({}) }));
  expect(screen.getByRole('heading', { name: 'This sign-in has ended' })).toBeInTheDocument();
  expect(global.fetch).not.toHaveBeenCalled();
});

describe('single sign-on', () => {
  const TO_PROVIDER = { redirectTo: 'https://idp.example/authorize?state=abc' };
  const withSso = (sso, step) => ({ ...SIGN_IN, ...step, sso: { ...NO_SSO, ...sso } });
  const isRefusing = { isPasswordAllowed: false };
  const ssoPath = '/oauth/interactions/request-1/sso';
  const enterEmail = async (value) =>
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value } });

  it('is not offered when there is none', async () => {
    await open(ok(SIGN_IN));
    await button('Sign in');
    expect(screen.queryByRole('button', { name: /^Continue/ })).not.toBeInTheDocument();
  });

  it('leads to the provider, next to the password', async () => {
    await open(ok(withSso({ providerName: 'Acme Okta' })), ok(TO_PROVIDER));
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    fireEvent.click(await button('Continue with Acme Okta'));
    await waitFor(() => expect(leaveTo).toHaveBeenCalledWith(TO_PROVIDER.redirectTo));
    expect(lastRequest()).toMatchObject({ path: ssoPath, body: {} });
    expect(screen.getByText('Taking you to your organization’s sign-in')).toBeInTheDocument();
  });

  it('is the only way when passwords are refused', async () => {
    await open(ok(withSso({ providerName: 'Acme Okta' }, isRefusing)), ok(TO_PROVIDER));
    const go = await button('Continue with Acme Okta');
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument();
    fireEvent.click(go);
    await waitFor(() => expect(leaveTo).toHaveBeenCalled());
  });

  it('asks for an address when only that says where to go', async () => {
    await open(ok(withSso({ isByEmail: true })), ok(TO_PROVIDER));
    const go = await button('Continue with single sign-on');
    fireEvent.click(go);
    await enterEmail('not an address');
    fireEvent.click(go);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    await enterEmail('ada@acme.example');
    fireEvent.click(go);
    await waitFor(() => expect(leaveTo).toHaveBeenCalled());
    expect(lastRequest()).toMatchObject({ path: ssoPath, body: { email: 'ada@acme.example' } });
  });

  it('needs no address when there is a default connection', async () => {
    const step = withSso({ isByEmail: true, providerName: 'Acme Okta' }, isRefusing);
    await open(ok(step), ok(TO_PROVIDER));
    fireEvent.click(await button('Continue with single sign-on'));
    await waitFor(() => expect(leaveTo).toHaveBeenCalled());
    expect(lastRequest().body).toEqual({});
  });

  it.each([
    ['FAILED', /did not work/],
    ['NO_ACCESS', /cannot sign in to Orders.*administrator of Acme/],
    ['NOT_RECENT', /needs you to sign in again/],
  ])('explains why it brought someone back: %s', async (problem, message) => {
    await open(ok(withSso({ providerName: 'Acme Okta', problem })));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).not.toHaveAttribute('aria-invalid');
  });

  it.each([
    ['SSO_NOT_AVAILABLE', /not set up for this email address/],
    ['SSO_PROVIDER_UNREACHABLE', /does not respond/],
  ])('explains why it could not begin: %s', async (code, message) => {
    await open(ok(withSso({ providerName: 'Acme Okta' })), refused(code));
    fireEvent.click(await button('Continue with Acme Okta'));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(leaveTo).not.toHaveBeenCalled();
  });

  it('takes the password away when the organization stops accepting it', async () => {
    const step = withSso({ providerName: 'Acme Okta' }, isRefusing);
    await open(ok(SIGN_IN), refused('SSO_REQUIRED'), ok(step));
    await signIn();
    await button('Continue with Acme Okta');
    expect(screen.getByRole('alert')).toHaveTextContent(/no longer accepts passwords/);
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
  });

  it('says so when no way to sign in is left', async () => {
    await open(ok(withSso({}, isRefusing)), ok(DONE));
    await screen.findByRole('heading', { name: 'Sign-in is not available' });
    fireEvent.click(await button('Return to Orders'));
    await waitFor(() => expect(leaveTo).toHaveBeenCalledWith(DONE.redirectTo));
  });

  it('shows the step again when someone comes back from the provider', async () => {
    const step = ok(withSso({ providerName: 'Acme Okta' }));
    await open(step, ok(TO_PROVIDER), step);
    fireEvent.click(await button('Continue with Acme Okta'));
    await waitFor(() => expect(leaveTo).toHaveBeenCalled());
    fireEvent(window, Object.assign(new Event('pageshow'), { persisted: true }));
    expect(await button('Continue with Acme Okta')).toBeInTheDocument();
  });
});

describe('the second factor', () => {
  const VERIFY = { step: 'SECOND_FACTOR', ...CLIENT, isEnrollment: false };
  const ENROLL = { ...VERIFY, isEnrollment: true };
  const SETUP = {
    factorId: 'factor-1',
    secret: 'ABCDEFGH',
    otpauthUri: 'otpauth://totp/Acme:ada?secret=ABCDEFGH',
    qrCodeSvg: '<svg xmlns="http://www.w3.org/2000/svg"/>',
  };
  const type = async (label, value) =>
    fireEvent.change(await screen.findByLabelText(label), { target: { value } });

  it('takes the code of the app, as it was pasted', async () => {
    await open(ok(VERIFY), ok(DONE));
    expect(await screen.findByRole('heading', { name: 'Confirm that it is you' })).toHaveFocus();
    const input = screen.getByLabelText('6-digit code');
    expect(input).toHaveAttribute('autocomplete', 'one-time-code');
    expect(input).toHaveAttribute('inputmode', 'numeric');
    await type('6-digit code', '123 456');
    expect(input).toBeValid();
    fireEvent.click(await button('Continue'));
    await waitFor(() => expect(leaveTo).toHaveBeenCalledWith(DONE.redirectTo));
    expect(lastRequest()).toMatchObject({
      path: '/oauth/interactions/request-1/mfa',
      body: { totpCode: '123456' },
    });
  });

  it('says that a code was wrong, and takes a recovery code instead', async () => {
    await open(ok(VERIFY), refused('INVALID_MFA_CODE'), refused('INVALID_MFA_CODE'), ok(DONE));
    await type('6-digit code', '123456');
    fireEvent.click(await button('Continue'));
    expect(await screen.findByText(/That code is not correct/)).toBeInTheDocument();
    expect(screen.getByLabelText('6-digit code')).toHaveValue('');
    fireEvent.click(await button('Use a recovery code'));
    expect(screen.queryByText(/That code is not correct/)).not.toBeInTheDocument();
    await type('Recovery code', 'used-0xtm-7q2d-w8ha');
    fireEvent.click(await button('Continue'));
    expect(await screen.findByText(/not correct, or was used before/)).toBeInTheDocument();
    await type('Recovery code', 'k3f9-0xtm-7q2d-w8ha');
    fireEvent.click(await button('Continue'));
    await waitFor(() => expect(leaveTo).toHaveBeenCalled());
    expect(lastRequest().body).toEqual({ recoveryCode: 'k3f9-0xtm-7q2d-w8ha' });
  });

  it('starts over when the sign-in took too long', async () => {
    await open(ok(VERIFY), refused('INVALID_MFA_CHALLENGE'), ok(SIGN_IN));
    await type('6-digit code', '123456');
    fireEvent.click(await button('Continue'));
    expect(await screen.findByRole('heading', { name: 'Sign in to Orders' })).toBeInTheDocument();
    expect(screen.getByText('That took too long. Sign in again.')).toBeInTheDocument();
  });

  it('is set up, and goes on only when the recovery codes are saved', async () => {
    const recoveryCodes = ['aaaa-bbbb-cccc-dddd', 'eeee-ffff-gggg-hhhh'];
    await open(
      ok(ENROLL),
      ok(SETUP),
      ok({ step: 'RECOVERY_CODES', ...CLIENT, recoveryCodes }),
      ok(DONE),
    );
    fireEvent.click(await button('Show the QR code'));
    const image = await screen.findByAltText('QR code for your authenticator app');
    expect(image.src).toBe(`data:image/svg+xml,${encodeURIComponent(SETUP.qrCodeSvg)}`);
    expect(screen.getByText('ABCD EFGH')).toBeInTheDocument();
    await type('6-digit code', '123456');
    fireEvent.click(await button('Continue'));

    expect(await screen.findByRole('heading', { name: 'Save your recovery codes' })).toHaveFocus();
    for (const code of recoveryCodes) expect(screen.getByText(code)).toBeInTheDocument();
    fireEvent.click(await button('Continue'));
    expect(global.fetch).toHaveBeenCalledTimes(3);
    fireEvent.click(screen.getByLabelText('I have saved my recovery codes'));
    fireEvent.click(await button('Continue'));
    await waitFor(() => expect(leaveTo).toHaveBeenCalledWith(DONE.redirectTo));
    expect(lastRequest().path).toBe('/oauth/interactions/request-1/continue');
  });
});
