import { expect, test } from '@jest/globals';
import { mapAttributes } from '../../src/modules/sso/attribute-mapping.js';

const mapped = (attributes, mapping) => mapAttributes(attributes, mapping);

test('uses the standard claims, unless a connection names others', () => {
  const attributes = { email: 'ADA@corp.example ', given_name: 'Ada', first: 'Augusta' };
  expect(mapped(attributes, {}).fields).toEqual({ email: 'ada@corp.example', givenName: 'Ada' });
  expect(mapped(attributes, { givenName: 'first', email: null }).fields).toEqual({
    givenName: 'Augusta',
  });
});

test('ignores everything that is not a profile field', () => {
  const attributes = { roles: ['admin'], groups: 'x', status: 'ACTIVE', metadata: {}, id: '1' };
  expect(mapped(attributes, {})).toEqual({ fields: {}, ignored: [] });
});

test('names the fields whose values it could not use', () => {
  const attributes = {
    email: 'not an address',
    name: 'x'.repeat(201),
    given_name: { $ne: null },
    family_name: ['a', 'b'],
    picture: 'javascript:alert(1)',
    preferred_username: 'ada',
  };
  expect(mapped(attributes, {})).toEqual({
    fields: { username: 'ada' },
    ignored: ['email', 'name', 'givenName', 'familyName', 'picture'],
  });
});

test('does not read inherited properties', () => {
  expect(mapped({}, { name: 'constructor' })).toEqual({ fields: {}, ignored: [] });
});
