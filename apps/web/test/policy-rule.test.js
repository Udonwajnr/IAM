import { toCondition, toEditor } from '@/components/security/policy-rule';

/** A part of what `GET /policies/operations` returns. `policies.test.js` of the API checks that. */
const CATALOG = {
  attributes: [
    { name: 'subject.type', type: 'string' },
    { name: 'resource.memberCount', type: 'number' },
    { name: 'subject.isEmailVerified', type: 'boolean' },
    { name: 'environment.time', type: 'datetime' },
    { name: 'subject.metadata.<key>', type: 'string, number or boolean' },
  ],
  operators: [
    { name: 'eq', operand: 'same' },
    { name: 'in', operand: 'list' },
    { name: 'gt', operand: 'same' },
    { name: 'exists', operand: 'none' },
  ],
};
const roundTrip = (condition) => toCondition(toEditor(condition, CATALOG), CATALOG);
const compare = (attribute, operator, value) => ({
  attribute,
  operator,
  ...(value !== undefined && { value }),
});

test.each([
  ['a text', compare('subject.type', 'eq', 'USER')],
  ['a number', compare('resource.memberCount', 'gt', 10)],
  ['a boolean', compare('subject.isEmailVerified', 'eq', true)],
  ['a time', compare('environment.time', 'gt', '2026-12-30T12:30:00.000Z')],
  ['a list', compare('subject.type', 'in', ['USER', 'END_USER'])],
  ['a list of numbers', compare('resource.memberCount', 'in', [1, 2])],
  ['no value', compare('subject.metadata.team', 'exists')],
  ['a metadata text', compare('subject.metadata.team', 'eq', 'blue')],
  ['a metadata number', compare('subject.metadata.level', 'eq', 3)],
  ['a metadata boolean', compare('subject.metadata.isBeta', 'eq', false)],
  ['a metadata text that looks like a number', compare('subject.metadata.code', 'eq', '007')],
  ['a metadata text that looks like a boolean', compare('subject.metadata.code', 'eq', 'true')],
  ['a metadata text with quotes', compare('subject.metadata.code', 'eq', '"a"')],
  ['an empty metadata text', compare('subject.metadata.code', 'eq', '')],
  ['a metadata text with spaces around it', compare('subject.metadata.code', 'eq', ' a ')],
])('rows keep %s', (_, comparison) => {
  const condition = { all: [comparison] };
  expect(toEditor(condition, CATALOG).mode).toBe('ROWS');
  expect(roundTrip(condition)).toEqual(condition);
});

test('rows keep whether one or all must be true', () => {
  const comparisons = [
    compare('subject.type', 'eq', 'USER'),
    compare('resource.memberCount', 'gt', 1),
  ];
  expect(roundTrip({ any: comparisons })).toEqual({ any: comparisons });
  expect(roundTrip({ all: comparisons })).toEqual({ all: comparisons });
});

test.each([
  ['a negation', { not: compare('subject.type', 'eq', 'USER') }],
  ['a group in a group', { all: [{ any: [compare('subject.type', 'eq', 'USER')] }] }],
  [
    'a comparison with another attribute',
    { all: [{ attribute: 'subject.type', operator: 'eq', valueFrom: 'resource.type' }] },
  ],
  ['an unknown attribute', { all: [compare('subject.shoeSize', 'eq', 'x')] }],
  ['an unknown operator', { all: [compare('subject.type', 'resembles', 'x')] }],
  ['a text with a comma in a list', { all: [compare('subject.type', 'in', ['a,b'])] }],
  ['a number in a list of texts', { all: [compare('subject.metadata.level', 'in', [1, 'a'])] }],
  ['a time with seconds', { all: [compare('environment.time', 'gt', '2026-12-30T12:30:15.000Z')] }],
])('%s is edited as JSON, unchanged', (_, condition) => {
  expect(toEditor(condition, CATALOG).mode).toBe('JSON');
  expect(roundTrip(condition)).toEqual(condition);
});

test('a policy without a condition always applies', () => {
  expect(toEditor(null, CATALOG).mode).toBe('ALWAYS');
  expect(roundTrip(null)).toBeNull();
});

test('text that is not JSON is refused', () => {
  expect(() => toCondition({ mode: 'JSON', json: '{ "all": [' }, CATALOG)).toThrow(SyntaxError);
});
