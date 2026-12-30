import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { leaveTo } from '@/lib/navigation';
import { useOrganization } from '@/components/dashboard/organization-provider';
import {
  anOrganization,
  answerWith,
  forgetEverything,
  page,
  refuse,
  requestsTo,
} from './support/api';
import { openDashboard, openMenu, press, type } from './support/dashboard';
import { currentPath } from './support/navigation';

jest.mock('next/navigation', () => jest.requireActual('./support/navigation'));
jest.mock('@/lib/navigation', () => ({
  ...jest.requireActual('@/lib/navigation'),
  leaveTo: jest.fn(),
}));

beforeEach(() => {
  forgetEverything();
  leaveTo.mockReset();
});

const TWO = {
  'GET /organizations': page([
    anOrganization('org-1', 'Acme'),
    anOrganization('org-2', 'Birch', ['members:read']),
  ]),
  'GET /organizations/org-2/security-alerts': page([]),
};
function Name() {
  return <h1>In {useOrganization().organization.name}</h1>;
}
const navigation = () => within(screen.getAllByRole('navigation', { name: /main/i })[0]);

describe('without a session', () => {
  test('nothing of the page is shown, and signing in returns to it', async () => {
    const requests = answerWith({ 'POST /auth/refresh': refuse(401, 'INVALID_REFRESH_TOKEN') });
    openDashboard('/dashboard/audit-logs?outcome=FAILURE');
    await waitFor(() => expect(currentPath()).toMatch(/^\/sign-in/));
    expect(currentPath()).toBe(
      `/sign-in?returnTo=${encodeURIComponent('/dashboard/audit-logs?outcome=FAILURE')}`,
    );
    expect(screen.queryByRole('heading', { name: 'Page' })).not.toBeInTheDocument();
    expect(requests.map(({ route }) => route)).toEqual(['POST /auth/refresh']);
  });

  test('an API that cannot be reached is not the same as being signed out', async () => {
    answerWith({
      'POST /auth/refresh': () => {
        throw new TypeError('offline');
      },
    });
    openDashboard('/dashboard');
    expect(await screen.findByText('The dashboard could not be loaded')).toBeInTheDocument();
    expect(currentPath()).toBe('/dashboard');

    answerWith();
    await press('Try again');
    expect(await screen.findByRole('heading', { name: 'Page' })).toBeInTheDocument();
  });
});

test('the navigation leaves out what the roles do not include', async () => {
  answerWith({
    'GET /organizations': page([anOrganization('org-1', 'Acme', ['members:read'])]),
  });
  openDashboard('/dashboard');
  await screen.findByRole('heading', { name: 'Page' });
  expect(navigation().getByRole('link', { name: 'Members' })).toBeInTheDocument();
  for (const name of ['Applications', 'End users', 'Audit log', 'Policies']) {
    expect(navigation().queryByRole('link', { name })).not.toBeInTheDocument();
  }
});

test('switching the organization starts the page afresh, and is remembered', async () => {
  answerWith(TWO);
  const { unmount } = openDashboard('/dashboard', <Name />);
  await screen.findByRole('heading', { name: 'In Acme' });
  await openMenu(/Acme/);
  fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Birch' }));
  expect(await screen.findByRole('heading', { name: 'In Birch' })).toBeInTheDocument();

  unmount();
  openDashboard('/dashboard', <Name />);
  expect(await screen.findByRole('heading', { name: 'In Birch' })).toBeInTheDocument();
});

test('an organization that is remembered but not theirs any more is not used', async () => {
  sessionStorage.setItem('identityhub.organization', 'org-9');
  answerWith();
  openDashboard('/dashboard', <Name />);
  expect(await screen.findByRole('heading', { name: 'In Acme' })).toBeInTheDocument();
});

test('someone without an organization creates the first one', async () => {
  const requests = answerWith({
    'GET /organizations': page([]),
    'POST /organizations': anOrganization('org-1', 'Acme'),
  });
  openDashboard('/dashboard', <Name />);
  type(await screen.findByLabelText('Name'), 'Acme');
  await press('Create organization');
  expect(await screen.findByRole('heading', { name: 'In Acme' })).toBeInTheDocument();
  expect(requestsTo(requests, 'POST /organizations')[0].body).toEqual({ name: 'Acme' });
});

test('signing out ends the session at the API', async () => {
  const requests = answerWith({ 'POST /auth/logout': null });
  openDashboard('/dashboard');
  await screen.findByRole('heading', { name: 'Page' });
  await openMenu(/account/i);
  expect(await screen.findByRole('menuitem', { name: 'Account and security' })).toHaveAttribute(
    'href',
    '/dashboard/account',
  );
  fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));
  await waitFor(() => expect(leaveTo).toHaveBeenCalledWith('/sign-in'));
  expect(requestsTo(requests, 'POST /auth/logout')).toHaveLength(1);
});

test('the command menu finds pages, only allowed ones', async () => {
  answerWith({
    'GET /organizations': page([anOrganization('org-1', 'Acme', ['members:read'])]),
  });
  openDashboard('/dashboard');
  await screen.findByRole('heading', { name: 'Page' });
  fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
  const input = await screen.findByRole('combobox');
  type(input, 'audit');
  expect(screen.queryByRole('option', { name: /^Audit log/ })).not.toBeInTheDocument();
  type(input, 'memb');
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(currentPath()).toMatch(/^\/dashboard\/members/);
});
