import { slugify } from '../../src/modules/organizations/slug.js';

it.each([
  ['Acme', 'acme'],
  ['  Café Zürich, Inc.  ', 'cafe-zurich-inc'],
  ['--A & B--', 'a-b'],
  ['日本語', 'organization'],
  ['x'.repeat(80), 'x'.repeat(50)],
  [`${'x'.repeat(49)} y`, 'x'.repeat(49)],
])('turns %j into %j', (name, slug) => {
  expect(slugify(name)).toBe(slug);
});
