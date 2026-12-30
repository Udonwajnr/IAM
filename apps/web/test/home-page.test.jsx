import { fireEvent, render, screen, within } from '@testing-library/react';
import HomePage from '@/app/page';
import { TokenLens } from '@/components/landing/token-lens';

const originalFetch = global.fetch;
const setReduced = (matches) => {
  window.matchMedia = (media) => ({
    media,
    matches,
    addEventListener() {},
    removeEventListener() {},
  });
};

beforeEach(() => {
  setReduced(false);
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ status: 'ok' }) });
});
afterEach(() => {
  global.fetch = originalFetch;
});

async function open() {
  const view = render(<HomePage />);
  await screen.findByText(/^The API is (running|not responding)/);
  return view;
}

test('says what it is, and whether the API runs', async () => {
  await open();
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Know who is asking.');
  expect(screen.getByText('The API is running')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/sign-in');
});

test('still renders and says so when the API is unreachable', async () => {
  global.fetch = jest.fn().mockRejectedValue(new TypeError('Failed to fetch'));
  await open();
  expect(screen.getByText(/The API is not responding/)).toBeInTheDocument();
  expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
});

test('links within the page lead to a section', async () => {
  const { container } = await open();
  const targets = [...container.querySelectorAll('a[href^="#"]')].map((link) => link.hash);
  expect(targets.length).toBeGreaterThan(4);
  for (const hash of targets) expect(container.querySelector(hash)).not.toBeNull();
});

test('the request is allowed only when everything is true, and the first refusal counts', async () => {
  await open();
  const lock = within(screen.getByRole('group', { name: 'What is true about the request' }));
  const flip = (name) => fireEvent.click(lock.getByRole('switch', { name: new RegExp(name) }));
  expect(screen.getByText(/No policy allows it, and no answer means no/)).toBeInTheDocument();
  flip('A policy allows it');
  expect(screen.getByText('Allowed.')).toBeInTheDocument();
  flip('No policy forbids it');
  expect(screen.getByText(/That outweighs any that allow/)).toBeInTheDocument();
  flip('Role allows it');
  expect(screen.getByText(/None of their roles/)).toBeInTheDocument();
});

test('a step of the sign-in shows its request', async () => {
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Your server trades it for tokens' }));
  expect(screen.getByText(/POST \/oauth\/token/)).toBeInTheDocument();
});

test('the marked part of the token really holds the claim', () => {
  const { container } = render(<TokenLens />);
  const encoded = container.querySelector('p[aria-hidden]');
  const payload = encoded.textContent.split('.')[1];
  const claims = JSON.parse(atob(payload.replaceAll('-', '+').replaceAll('_', '/')));
  for (const [name, value] of Object.entries(claims)) {
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name} `) }));
    const marked = encoded.querySelector('.text-engrave-teal').textContent;
    const start = payload.indexOf(marked);
    // Whole groups of four around the mark, which is what can be decoded alone.
    const from = start - (start % 4);
    const text = atob(payload.slice(from, Math.ceil((start + marked.length) / 4) * 4));
    expect(text).toContain(`"${name}":${JSON.stringify(value)}`);
  }
});

test('the animations can be paused, and are off for people who want less motion', async () => {
  const { container, unmount } = await open();
  const page = container.querySelector('[data-motion]');
  expect(page).toHaveAttribute('data-motion', 'on');
  fireEvent.click(screen.getByRole('button', { name: 'Pause the animations' }));
  expect(page).toHaveAttribute('data-motion', 'off');
  unmount();

  setReduced(true);
  const { container: calm } = await open();
  expect(calm.querySelector('[data-motion]')).toHaveAttribute('data-motion', 'off');
  expect(screen.queryByRole('button', { name: /animations/ })).not.toBeInTheDocument();
});
