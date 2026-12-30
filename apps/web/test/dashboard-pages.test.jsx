import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { NewApplicationPage } from '@/components/applications/new-application-page';
import { SecretActions } from '@/components/applications/secret-actions';
import { AuditLogPage } from '@/components/audit/audit-log-page';
import { EndUserPage } from '@/components/end-users/end-user-page';
import { EndUsersPage } from '@/components/end-users/end-users-page';
import { MemberPage } from '@/components/members/member-page';
import { OverviewPage } from '@/components/overview/overview-page';
import {
  anOrganization,
  answerWith,
  forgetEverything,
  OWNER_PERMISSIONS,
  page,
  refuse,
  requestsTo,
} from './support/api';
import { openDashboard, press, type } from './support/dashboard';
import { currentPath, goTo } from './support/navigation';

jest.mock('next/navigation', () => jest.requireActual('./support/navigation'));

const ORG = '/organizations/org-1';
const inDialog = async () => within(await screen.findByRole('dialog'));
const inAlert = async () => within(await screen.findByRole('alertdialog'));
const last = (requests, route) => requestsTo(requests, route).at(-1);

beforeEach(forgetEverything);

const event = (id, action) => ({
  id,
  action,
  category: 'AUTHENTICATION',
  outcome: 'FAILURE',
  severity: 'WARNING',
  createdAt: '2026-12-30T10:00:00.000Z',
  actor: { type: 'ANONYMOUS', id: null, name: null, email: null },
  resource: null,
  application: null,
  ipAddress: '192.0.2.1',
});

describe('the audit log', () => {
  const LIST = `GET ${ORG}/audit-logs`;
  const open = (path = '/dashboard/audit-logs') => openDashboard(path, <AuditLogPage />);

  test('goes through pages and back, and starts over when a filter changes', async () => {
    const requests = answerWith({
      [LIST]: ({ query }) =>
        query.cursor === 'second'
          ? page([event('2', 'session.revoked')])
          : page([event('1', 'end_user.login_failed')], 'second'),
    });
    open();
    await screen.findByRole('button', { name: /login failed/i });
    expect(screen.getByRole('button', { name: 'Previous' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await press('Next');
    await screen.findByRole('button', { name: /session revoked/i });
    expect(screen.getByText('Page 2')).toBeInTheDocument();
    await press('Previous');
    await screen.findByRole('button', { name: /login failed/i });
    await press('Next');
    await screen.findByText('Page 2');

    type(screen.getByLabelText('All outcomes'), 'FAILURE');
    await screen.findByText('Page 1');
    expect(last(requests, LIST).query).toMatchObject({ outcome: 'FAILURE' });
    expect(last(requests, LIST).query).not.toHaveProperty('cursor');
    expect(currentPath()).toBe('/dashboard/audit-logs?outcome=FAILURE');
  });

  test('goes back one page at a time', async () => {
    const NEXT = { undefined: 'second', second: 'third' };
    const requests = answerWith({
      [LIST]: ({ query }) => page([event('1', 'session.revoked')], NEXT[query.cursor] ?? null),
    });
    open();
    for (const text of ['Page 2', 'Page 3']) {
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Next' })).not.toHaveAttribute(
          'aria-disabled',
          'true',
        ),
      );
      await press('Next');
      await screen.findByText(text);
    }
    await press('Previous');
    await screen.findByText('Page 2');
    await waitFor(() => expect(last(requests, LIST).query.cursor).toBe('second'));
  });

  test('takes its filters from the address, and days are those of the reader', async () => {
    const requests = answerWith({ [LIST]: page([event('1', 'end_user.login_failed')]) });
    open('/dashboard/audit-logs?category=SSO&fromDay=2026-12-01&toDay=2026-12-02&actorId=user-7');
    await screen.findByRole('button', { name: /login failed/i });
    expect(last(requests, LIST).query).toEqual({
      category: 'SSO',
      actorId: 'user-7',
      from: new Date(2026, 11, 1).toISOString(),
      to: new Date(2026, 11, 2, 23, 59, 59, 999).toISOString(),
      limit: '25',
    });
    expect(screen.getByLabelText('All categories')).toHaveValue('SSO');
  });

  test('says when nothing matches, and offers to clear the filters', async () => {
    answerWith({
      [LIST]: ({ query }) => page(query.search ? [] : [event('1', 'end_user.login_failed')]),
    });
    open('/dashboard/audit-logs?search=nothing');
    expect(await screen.findByText('No events match these filters')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Clear filters' }).at(-1));
    expect(await screen.findByRole('button', { name: /login failed/i })).toBeInTheDocument();
    expect(currentPath()).toBe('/dashboard/audit-logs');
  });

  test('explains a refusal, and offers a new attempt only where it can help', async () => {
    answerWith({ [LIST]: refuse(403, 'FORBIDDEN') });
    const { unmount } = open();
    expect(await screen.findByText('You do not have access to this')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    unmount();

    let isDown = true;
    answerWith({
      [LIST]: () =>
        isDown ? refuse(500, 'INTERNAL_ERROR') : page([event('1', 'end_user.login_failed')]),
    });
    open();
    expect(await screen.findByText('Request ID: request-1')).toBeInTheDocument();
    isDown = false;
    await press('Try again');
    expect(await screen.findByRole('button', { name: /login failed/i })).toBeInTheDocument();
  });

  test('offers no export without the permission', async () => {
    answerWith({
      [LIST]: page([]),
      'GET /organizations': page([anOrganization('org-1', 'Acme', ['audit-logs:read'])]),
    });
    open();
    await screen.findByText('No events yet');
    expect(screen.queryByRole('button', { name: 'Export' })).not.toBeInTheDocument();
  });
});

describe('applications', () => {
  const CREATE = `POST ${ORG}/applications`;

  test('an application is created as it was filled in', async () => {
    const requests = answerWith({ [CREATE]: { id: 'app-1' } });
    openDashboard('/dashboard/applications/new', <NewApplicationPage />);
    type(await screen.findByLabelText('Name'), ' Shop ');
    fireEvent.click(screen.getByRole('radio', { name: /single-page/i }));
    type(
      screen.getByLabelText('Redirect URIs'),
      'https://shop.example/a\n\n https://shop.example/b ',
    );
    fireEvent.click(screen.getByRole('checkbox', { name: /Keep people signed in/ }));
    await press('Create application');
    await waitFor(() => expect(currentPath()).toBe('/dashboard/applications/app-1'));
    expect(last(requests, CREATE).body).toEqual({
      name: 'Shop',
      applicationType: 'SPA',
      redirectUris: ['https://shop.example/a', 'https://shop.example/b'],
      grantTypes: ['AUTHORIZATION_CODE'],
      oidcScopes: expect.arrayContaining(['openid', 'profile', 'email']),
      subjectType: 'PUBLIC',
    });
  });

  test('a refused value is explained at its field, and nothing typed is lost', async () => {
    answerWith({
      [CREATE]: refuse(400, 'VALIDATION_FAILED', {
        details: [{ path: 'redirectUris.0', message: 'Must use https' }],
      }),
    });
    openDashboard('/dashboard/applications/new', <NewApplicationPage />);
    type(await screen.findByLabelText('Name'), 'Shop');
    const field = screen.getByLabelText('Redirect URIs');
    type(field, 'http://shop.example');
    await press('Create application');
    await waitFor(() => expect(field).toBeInvalid());
    expect(field).toHaveAccessibleDescription(/Must use https/);
    expect(field).toHaveValue('http://shop.example');
    expect(currentPath()).toBe('/dashboard/applications/new');
  });

  test('a client secret is shown once, and stays until it is saved', async () => {
    const onChanged = jest.fn();
    answerWith({
      [`POST ${ORG}/applications/app-1/client-secret`]: {
        clientSecret: 'secret-value',
        application: { id: 'app-1', name: 'Shop', hasClientSecret: true },
      },
    });
    openDashboard(
      '/dashboard',
      <SecretActions
        application={{ id: 'app-1', name: 'Shop' }}
        action="create"
        onClose={() => {}}
        onChanged={onChanged}
      />,
    );
    fireEvent.click((await inAlert()).getByRole('button', { name: 'Create secret' }));
    expect(await screen.findByText('secret-value')).toBeInTheDocument();
    const dialog = screen.getByRole('dialog', { name: 'Client secret of Shop' });
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.getByText('secret-value')).toBeInTheDocument();
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('secret-value');

    const saved = within(dialog).getByRole('checkbox', { name: 'I have saved the secret' });
    expect(saved).toBeRequired();
    fireEvent.click(saved);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByText('secret-value')).not.toBeInTheDocument());
    expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ hasClientSecret: true }));
  });
});

describe('members', () => {
  const ROLES = [
    {
      id: 'role-owner',
      key: 'owner',
      name: 'Owner',
      isSystem: true,
      description: '',
      permissions: ['members:read'],
    },
    {
      id: 'role-viewer',
      key: 'viewer',
      name: 'Viewer',
      isSystem: true,
      description: '',
      permissions: ['members:read'],
    },
  ];
  const member = (more) => ({
    id: 'membership-2',
    status: 'ACTIVE',
    joinedAt: '2026-12-01T10:00:00.000Z',
    user: { id: 'user-2', name: 'Grace', email: 'grace@example.com' },
    roles: [ROLES[1]],
    ...more,
  });
  const MEMBER = `${ORG}/members/membership-2`;
  const answers = {
    [`GET ${MEMBER}`]: member(),
    [`GET ${ORG}/roles`]: page(ROLES),
    [`GET ${ORG}/audit-logs`]: page([]),
  };
  const open = () =>
    openDashboard('/dashboard/members/membership-2', <MemberPage membershipId="membership-2" />);

  test('suspending names the person and shows the new status', async () => {
    const requests = answerWith({
      ...answers,
      [`PATCH ${MEMBER}`]: member({ status: 'SUSPENDED' }),
    });
    open();
    await press('Suspend');
    const dialog = await inAlert();
    expect(dialog.getByRole('heading', { name: 'Suspend Grace?' })).toBeInTheDocument();
    expect(requestsTo(requests, `PATCH ${MEMBER}`)).toHaveLength(0);
    fireEvent.click(dialog.getByRole('button', { name: 'Suspend member' }));
    expect(await screen.findByText('Suspended')).toBeInTheDocument();
    expect(last(requests, `PATCH ${MEMBER}`).body).toEqual({ status: 'SUSPENDED' });
  });

  test('closing a dialog gives the focus back to its button', async () => {
    answerWith(answers);
    open();
    const button = await screen.findByRole('button', { name: 'Suspend' });
    button.focus();
    fireEvent.click(button);
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toContainElement(document.activeElement);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(button).toHaveFocus());
  });

  test('roles are changed as a whole, and a refusal stays in the dialog', async () => {
    const requests = answerWith({
      ...answers,
      [`PATCH ${MEMBER}`]: refuse(409, 'LAST_OWNER'),
    });
    open();
    await press('Change roles');
    const dialog = await inDialog();
    fireEvent.click(await dialog.findByRole('checkbox', { name: /Owner/ }));
    fireEvent.click(dialog.getByRole('button', { name: 'Save roles' }));
    expect(await dialog.findByText('Refused: LAST_OWNER')).toBeInTheDocument();
    expect(last(requests, `PATCH ${MEMBER}`).body).toEqual({
      roleIds: ['role-owner', 'role-viewer'],
    });
  });

  test('someone who may only look finds no way to change anything', async () => {
    answerWith({
      ...answers,
      'GET /organizations': page([anOrganization('org-1', 'Acme', ['members:read'])]),
    });
    open();
    await screen.findByRole('heading', { level: 1, name: /Grace/ });
    for (const name of ['Change roles', 'Suspend', 'Remove member']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  test('one of another organization does not exist here', async () => {
    answerWith({ ...answers, [`GET ${MEMBER}`]: refuse(404, 'NOT_FOUND') });
    open();
    expect(await screen.findByText('This does not exist')).toBeInTheDocument();
  });
});

describe('end users', () => {
  const endUser = (more) => ({
    id: 'eu-1',
    email: 'alan@example.com',
    name: 'Alan',
    username: null,
    status: 'ACTIVE',
    emailVerifiedAt: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    metadata: {},
    profile: {},
    identities: [],
    hasSecondFactor: false,
    ...more,
  });
  const LIST = `GET ${ORG}/end-users`;

  test('searching asks the API, once the person stops typing', async () => {
    const requests = answerWith({
      [LIST]: ({ query }) => page(query.search ? [] : [endUser()]),
    });
    openDashboard('/dashboard/users', <EndUsersPage />);
    expect(await screen.findByRole('link', { name: 'Alan' })).toHaveAttribute(
      'href',
      '/dashboard/users/eu-1',
    );
    const search = screen.getByLabelText('Search end users');
    type(search, 'zo');
    type(search, 'zoe');
    expect(await screen.findByText('No end users match')).toBeInTheDocument();
    expect(requestsTo(requests, LIST).map(({ query }) => query.search)).toEqual([undefined, 'zoe']);
  });

  test('an empty list says what belongs there, and creating one opens it', async () => {
    const CREATE = `POST ${ORG}/end-users`;
    const requests = answerWith({ [LIST]: page([]), [CREATE]: endUser() });
    openDashboard('/dashboard/users', <EndUsersPage />);
    await screen.findByText('No end users yet');
    fireEvent.click(screen.getAllByRole('button', { name: 'Create end user' })[0]);
    const dialog = await inDialog();
    type(dialog.getByLabelText('Email'), 'alan@example.com');
    fireEvent.click(dialog.getByRole('button', { name: 'Create end user' }));
    await waitFor(() => expect(currentPath()).toBe('/dashboard/users/eu-1'));
    expect(last(requests, CREATE).body).toMatchObject({ email: 'alan@example.com', name: null });
  });

  test('suspending changes the status and the action offered', async () => {
    const requests = answerWith({
      [`GET ${ORG}/end-users/eu-1`]: endUser(),
      [`POST ${ORG}/end-users/eu-1/suspend`]: endUser({ status: 'SUSPENDED' }),
    });
    openDashboard('/dashboard/users/eu-1', <EndUserPage endUserId="eu-1" />);
    await press('Suspend');
    fireEvent.click((await inAlert()).getByRole('button', { name: 'Suspend end user' }));
    expect(await screen.findByRole('button', { name: 'Reactivate' })).toBeInTheDocument();
    expect(requestsTo(requests, `POST ${ORG}/end-users/eu-1/suspend`)).toHaveLength(1);
  });

  test('IDs from the address cannot reach another path of the API', async () => {
    const requests = answerWith({
      [`GET ${ORG}/end-users/..%2F..%2Fme`]: refuse(400, 'VALIDATION_FAILED'),
    });
    openDashboard('/dashboard/users/x', <EndUserPage endUserId="../../me" />);
    expect(await screen.findByText('This address is not valid')).toBeInTheDocument();
    expect(requests.at(-1).route).toContain('..%2F..%2Fme');
  });
});

describe('the overview', () => {
  const numbers = (more) => ({
    endUsers: { total: 1234, active: 1200 },
    applications: { total: 2, active: 2 },
    members: { total: 3, active: 3 },
    activeSessions: 17,
    unresolvedAlerts: 0,
    signIns: [
      { date: '2026-12-29', succeeded: 5, failed: 1 },
      { date: '2026-12-30', succeeded: 0, failed: 0 },
    ],
    ...more,
  });
  const open = (statistics, organization) => {
    answerWith({
      [`GET ${ORG}/statistics`]: statistics,
      [`GET ${ORG}/audit-logs`]: page([]),
      ...(organization && { 'GET /organizations': page([organization]) }),
    });
    openDashboard('/dashboard', <OverviewPage />);
  };

  test('shows the numbers of the API, zero included', async () => {
    open(numbers());
    expect(await screen.findByText('1,234')).toBeInTheDocument();
    expect(screen.getByText('17')).toBeInTheDocument();
    expect(screen.getByText('not resolved').parentElement).toHaveTextContent('0');
    expect(screen.queryByText('Register your first application')).not.toBeInTheDocument();
  });

  test('draws no chart without sign-ins, and helps to get started', async () => {
    open(numbers({ applications: { total: 0, active: 0 }, signIns: [] }));
    expect(await screen.findByText('Nobody has signed in during this period')).toBeInTheDocument();
    expect(screen.getByText('Register your first application')).toBeInTheDocument();
  });

  test('shows no numbers when they could not be loaded', async () => {
    open(refuse(500, 'INTERNAL_ERROR'));
    expect((await screen.findAllByText('This could not be loaded')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Sessions of end users')).not.toBeInTheDocument();
  });

  test('leaves out what the roles do not include', async () => {
    open(
      { members: { total: 3, active: 3 } },
      anOrganization('org-1', 'Acme', ['organization:read', 'members:read']),
    );
    expect(await screen.findByText('3 active')).toBeInTheDocument();
    expect(screen.queryByText('Sessions of end users')).not.toBeInTheDocument();
    expect(screen.queryByText('Recent activity')).not.toBeInTheDocument();
  });
});

test('a change that needs proof goes through after confirming', async () => {
  let isProved = false;
  const RESET = `POST ${ORG}/end-users/eu-1/reset-mfa`;
  const requests = answerWith({
    'GET /organizations': page([
      anOrganization('org-1', 'Acme', [...OWNER_PERMISSIONS, 'end-users:reset-mfa']),
    ]),
    [`GET ${ORG}/end-users/eu-1`]: {
      id: 'eu-1',
      email: 'alan@example.com',
      name: 'Alan',
      status: 'ACTIVE',
      createdAt: '2026-12-01T10:00:00.000Z',
      metadata: {},
      profile: {},
      identities: [],
      hasSecondFactor: true,
    },
    [RESET]: () => (isProved ? null : refuse(403, 'STEP_UP_REQUIRED')),
    'POST /auth/mfa/step-up': { challengeToken: 'challenge', methods: ['PASSWORD'] },
    'POST /auth/mfa/step-up/verify': () => {
      isProved = true;
      return null;
    },
  });
  openDashboard('/dashboard/users/eu-1', <EndUserPage endUserId="eu-1" />);
  await press('Reset');
  fireEvent.click((await inAlert()).getByRole('button', { name: 'Reset second factor' }));
  type(await screen.findByLabelText('Password'), 'a long password');
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  expect(await screen.findByText('Second factor reset')).toBeInTheDocument();
  expect(requestsTo(requests, RESET)).toHaveLength(2);
  goTo('/dashboard');
});
