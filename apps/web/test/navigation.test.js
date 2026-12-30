/** @jest-environment node */
import { existsSync, globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { toSafePath } from '@/lib/navigation';

const SOURCE = path.join(__dirname, '../src');
const files = globSync('**/*.{js,jsx}', { cwd: SOURCE });
const read = (file) => readFileSync(path.join(SOURCE, file), 'utf8');

describe('toSafePath', () => {
  test.each(['/dashboard', '/dashboard/audit-logs?outcome=FAILURE&search=a%2Fb'])(
    'keeps %s',
    (path) => expect(toSafePath(path)).toBe(path),
  );

  test.each([
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    '\\\\evil.example',
    '/\t/evil.example',
    '/\n//evil.example',
    'javascript:alert(1)',
    'dashboard',
    '',
    undefined,
    null,
    ['/dashboard'],
  ])('does not follow %j', (value) => expect(toSafePath(value)).toBe('/dashboard'));
});

/** The page file for a path, where `[x]` matches one segment. */
function hasPage(address) {
  let folders = ['app'];
  for (const segment of address.split('/').filter(Boolean)) {
    folders = folders.flatMap((folder) =>
      globSync('*/', { cwd: path.join(SOURCE, folder) })
        .map((name) => name.replace(/\/$/, ''))
        .filter((name) => name === segment || (name.startsWith('[') && segment !== 'new'))
        .map((name) => `${folder}/${name}`),
    );
  }
  return folders.some((folder) => existsSync(path.join(SOURCE, folder, 'page.jsx')));
}

test('every link of the dashboard leads to a page', () => {
  const links = new Set(
    files.flatMap((file) =>
      [...read(file).matchAll(/['"`](\/dashboard[^'"`?#]*)/g)].map(([, link]) =>
        link.replace(/\$\{[^}]*\}/g, 'x'),
      ),
    ),
  );
  expect(links.size).toBeGreaterThan(20);
  expect([...links].filter((link) => !hasPage(link))).toEqual([]);
});

test('every permission that the dashboard asks for exists in the API', () => {
  const known = readFileSync(
    path.join(__dirname, '../../api/src/modules/authorization/permissions.js'),
    'utf8',
  );
  const asked = new Set(
    files.flatMap((file) =>
      [...read(file).matchAll(/(?:can\(|needs: |permission: )'([a-z-]+:[a-z-]+)'/g)].map(
        ([, key]) => key,
      ),
    ),
  );
  expect(asked.size).toBeGreaterThan(20);
  expect([...asked].filter((key) => !known.includes(`'${key}'`))).toEqual([]);
});

test('no source has a color of its own or reaches past the API client', () => {
  const offenders = files.filter(
    (file) =>
      (file.startsWith('components/') && /#[0-9a-f]{6}\b/i.test(read(file))) ||
      (/\bfetch\(/.test(read(file)) && file !== 'lib/api.js'),
  );
  expect(offenders).toEqual([]);
});
