import {
  CONDITION_LIMITS,
  evaluateCondition,
  OPERATORS,
  TYPES,
  UNKNOWN,
  validateCondition,
} from '../../src/modules/authorization/conditions.js';

const ATTRIBUTES = {
  'subject.id': TYPES.STRING,
  'subject.name': TYPES.STRING,
  'subject.level': TYPES.NUMBER,
  'subject.isVerified': TYPES.BOOLEAN,
  'subject.roles': TYPES.STRING_LIST,
  'subject.since': TYPES.DATETIME,
  'subject.other': TYPES.STRING,
  'subject.metadata.x': TYPES.ANY,
};
const VALUES = {
  'subject.id': 'u1',
  'subject.name': 'Ada Lovelace',
  'subject.level': 100,
  'subject.isVerified': true,
  'subject.roles': ['editor', 'auditor'],
  'subject.since': new Date('2026-01-01T00:00:00Z'),
  'subject.other': 'u1',
};
const typeOf = (path) => (Object.hasOwn(ATTRIBUTES, path) ? ATTRIBUTES[path] : undefined);
const issuesOf = (condition) => validateCondition(condition, { typeOf });
const is = (attribute, operator, value) => ({ attribute: `subject.${attribute}`, operator, value });
const evaluate = (condition, changes = {}) => {
  expect(issuesOf(condition)).toEqual([]);
  return evaluateCondition(condition, (path) => ({ ...VALUES, ...changes })[path]);
};

describe('operators', () => {
  it.each([
    ['eq', is('name', 'eq', 'Ada Lovelace'), is('name', 'eq', 'ada lovelace')],
    ['eq', is('level', 'eq', 100), is('level', 'eq', 101)],
    ['eq', is('isVerified', 'eq', true), is('isVerified', 'eq', false)],
    [
      'eq',
      is('since', 'eq', '2026-01-01T01:00:00+01:00'),
      is('since', 'eq', '2026-01-01T01:00:00Z'),
    ],
    ['neq', is('name', 'neq', 'Bob'), is('name', 'neq', 'Ada Lovelace')],
    ['in', is('id', 'in', ['u1', 'u2']), is('id', 'in', ['u2'])],
    ['in', is('level', 'in', [1, 100]), is('level', 'in', [1])],
    ['not_in', is('id', 'not_in', ['u2']), is('id', 'not_in', ['u1'])],
    ['contains', is('roles', 'contains', 'editor'), is('roles', 'contains', 'edit')],
    ['contains', is('name', 'contains', 'Love'), is('name', 'contains', 'love')],
    ['starts_with', is('name', 'starts_with', 'Ada'), is('name', 'starts_with', 'Lovelace')],
    ['ends_with', is('name', 'ends_with', 'Lovelace'), is('name', 'ends_with', 'Ada')],
    ['gt', is('level', 'gt', 99), is('level', 'gt', 100)],
    ['gt', is('since', 'gt', '2025-12-31T23:59:59Z'), is('since', 'gt', '2026-01-01T00:00:00Z')],
    ['gte', is('level', 'gte', 100), is('level', 'gte', 101)],
    ['lt', is('level', 'lt', 101), is('level', 'lt', 100)],
    ['lte', is('level', 'lte', 100), is('level', 'lte', 99)],
    ['exists', is('id', 'exists'), { attribute: 'subject.metadata.x', operator: 'exists' }],
    [
      'not_exists',
      { attribute: 'subject.metadata.x', operator: 'not_exists' },
      is('id', 'not_exists'),
    ],
  ])('%s: %j is met, %j is not', (_operator, met, notMet) => {
    const clean = (condition) => JSON.parse(JSON.stringify(condition));
    expect(evaluate(clean(met))).toBe(true);
    expect(evaluate(clean(notMet))).toBe(false);
  });

  it('compares two attributes', () => {
    const same = { attribute: 'subject.id', operator: 'eq', valueFrom: 'subject.other' };
    expect(evaluate(same)).toBe(true);
    expect(evaluate(same, { 'subject.other': 'u2' })).toBe(false);
    const listed = { attribute: 'subject.id', operator: 'in', valueFrom: 'subject.roles' };
    expect(evaluate(listed)).toBe(false);
    expect(evaluate(listed, { 'subject.id': 'editor' })).toBe(true);
  });
});

const VALUE_OPERATORS = Object.keys(OPERATORS).filter((name) => OPERATORS[name].operand !== 'none');
const valueFor = (name) =>
  ({ list: ['a'], text: 'a', same: name === 'eq' || name === 'neq' ? 'a' : 1 })[
    OPERATORS[name].operand
  ];

describe('missing values', () => {
  it.each(VALUE_OPERATORS)('make %s unknown, also when negated', (operator) => {
    const condition = { attribute: 'subject.metadata.x', operator, value: valueFor(operator) };
    for (const missing of [undefined, null]) {
      const changes = { 'subject.metadata.x': missing };
      expect(evaluate(condition, changes)).toBe(UNKNOWN);
      expect(evaluate({ not: condition }, changes)).toBe(UNKNOWN);
    }
  });

  it('are not equal to each other', () => {
    const condition = { attribute: 'subject.id', operator: 'eq', valueFrom: 'subject.other' };
    for (const missing of [undefined, null]) {
      const changes = { 'subject.id': missing, 'subject.other': missing };
      expect(evaluate(condition, changes)).toBe(UNKNOWN);
      expect(evaluate({ ...condition, operator: 'neq' }, changes)).toBe(UNKNOWN);
    }
  });

  it('are what exists and not_exists are for', () => {
    const exists = { attribute: 'subject.metadata.x', operator: 'exists' };
    for (const missing of [undefined, null]) {
      expect(evaluate(exists, { 'subject.metadata.x': missing })).toBe(false);
      expect(
        evaluate({ ...exists, operator: 'not_exists' }, { 'subject.metadata.x': missing }),
      ).toBe(true);
    }
    for (const present of ['', 0, false]) {
      expect(evaluate(exists, { 'subject.metadata.x': present })).toBe(true);
    }
  });
});

describe('types', () => {
  it.each([
    ['eq', 100, '100'],
    ['neq', 100, '100'],
    ['eq', true, 'true'],
    ['eq', true, 1],
    ['eq', 0, false],
    ['in', ['100'], 100],
    ['not_in', ['100'], 100],
    ['gt', 50, '100'],
    ['lte', 500, '100'],
    ['contains', '1', 100],
  ])('are not converted: %s %j with %j is unknown', (operator, value, actual) => {
    const condition = { attribute: 'subject.metadata.x', operator, value };
    expect(evaluate(condition, { 'subject.metadata.x': actual })).toBe(UNKNOWN);
  });

  it('gives an empty text from an attribute no meaning as a part of another', () => {
    const condition = (operator) => ({
      attribute: 'subject.name',
      operator,
      valueFrom: 'subject.other',
    });
    for (const operator of ['contains', 'starts_with', 'ends_with']) {
      expect(evaluate(condition(operator), { 'subject.other': '' })).toBe(UNKNOWN);
    }
  });
});

describe('groups', () => {
  const T = is('id', 'eq', 'u1');
  const F = is('id', 'eq', 'nobody');
  const U = is('metadata.x', 'eq', 'a');
  it.each([
    [{ all: [T, T] }, true],
    [{ all: [T, F] }, false],
    [{ all: [T, U] }, UNKNOWN],
    [{ all: [U, F] }, false],
    [{ any: [F, T] }, true],
    [{ any: [F, F] }, false],
    [{ any: [F, U] }, UNKNOWN],
    [{ any: [U, T] }, true],
    [{ not: T }, false],
    [{ not: F }, true],
    [{ not: { all: [T, U] } }, UNKNOWN],
    [{ not: { not: T } }, true],
    [null, true],
  ])('%j is %s', (condition, expected) => {
    expect(evaluate(condition)).toBe(expected);
  });
});

describe('validation', () => {
  it.each([
    ['an unsupported operator', is('id', 'matches', '.*'), 'condition.operator'],
    ['an inherited name as operator', is('id', 'constructor', 'x'), 'condition.operator'],
    ['an unknown attribute', is('salary', 'eq', 1), 'condition.attribute'],
    [
      'an inherited name as attribute',
      { attribute: 'subject.__proto__', operator: 'exists' },
      'condition.attribute',
    ],
    ['no attribute', { operator: 'eq', value: 1 }, 'condition.attribute'],
    ['a value of the wrong type', is('level', 'eq', '100'), 'condition.value'],
    ['a value that is null', is('id', 'eq', null), 'condition.value'],
    ['a value that is an object', is('id', 'eq', { $ne: '' }), 'condition.value'],
    ['a date that is none', is('since', 'gt', 'yesterday'), 'condition.value'],
    ['a date without time zone', is('since', 'gt', '2026-01-01T00:00:00'), 'condition.value'],
    ['a list with mixed types', is('id', 'in', ['a', 1]), 'condition.value'],
    ['an empty list', is('id', 'in', []), 'condition.value'],
    ['one value for a list', is('id', 'in', 'u1'), 'condition.value'],
    ['an empty prefix', is('id', 'starts_with', ''), 'condition.value'],
    ['order on text', is('id', 'gt', 'a'), 'condition.operator'],
    ['equality on a list', is('roles', 'eq', 'a'), 'condition.operator'],
    ['no value', { attribute: 'subject.id', operator: 'eq' }, 'condition'],
    ['two values', { ...is('id', 'eq', 'a'), valueFrom: 'subject.other' }, 'condition'],
    ['a value for exists', is('id', 'exists', true), 'condition.value'],
    ['an unknown field', { ...is('id', 'eq', 'a'), code: 'x' }, 'condition.code'],
    [
      'attributes that cannot be equal',
      { attribute: 'subject.id', operator: 'eq', valueFrom: 'subject.level' },
      'condition.valueFrom',
    ],
    [
      'an unknown second attribute',
      { attribute: 'subject.id', operator: 'eq', valueFrom: 'request.id' },
      'condition.valueFrom',
    ],
    ['an empty group', { all: [] }, 'condition.all'],
    ['a group that is no list', { any: {} }, 'condition.any'],
    ['two groups at once', { all: [is('id', 'exists')], any: [] }, 'condition'],
    ['a list as condition', [], 'condition'],
    ['code', 'subject.id === "u1"', 'condition'],
    ['nothing', undefined, 'condition'],
    ['an empty object', {}, 'condition.attribute'],
    ['a nested mistake', { not: { all: [is('id', 'eq', 1)] } }, 'condition.not.all.0.value'],
  ])('rejects %s', (_case, condition, path) => {
    const input = condition && JSON.parse(JSON.stringify(condition));
    expect(issuesOf(input).map((issue) => issue.path)).toContain(path);
  });

  it('reports every problem', () => {
    expect(issuesOf({ all: [is('id', 'eq', 1), is('level', 'eq', 'a')] })).toHaveLength(2);
  });

  it('limits depth, size, lists and text', () => {
    const nest = (levels) =>
      Array.from({ length: levels - 1 }).reduce((inner) => ({ not: inner }), is('id', 'eq', 'a'));
    const { depth, nodes, listItems, textLength } = CONDITION_LIMITS;
    expect(issuesOf(nest(depth))).toEqual([]);
    expect(issuesOf(nest(depth + 1))).toHaveLength(1);
    const wide = (count) => ({ any: Array(count).fill(is('id', 'eq', 'a')) });
    expect(issuesOf(wide(nodes - 1))).toEqual([]);
    expect(issuesOf(wide(nodes))).toHaveLength(1);
    expect(issuesOf(is('id', 'in', Array(listItems).fill('a')))).toEqual([]);
    expect(issuesOf(is('id', 'in', Array(listItems + 1).fill('a')))).toHaveLength(1);
    expect(issuesOf(is('id', 'eq', 'a'.repeat(textLength + 1)))).toHaveLength(1);
  });

  it('is quick and safe with hostile input', () => {
    const deep = JSON.parse(`${'{"not":'.repeat(20_000)}{}${'}'.repeat(20_000)}`);
    expect(issuesOf(deep)).toHaveLength(1);
    expect(issuesOf({ all: Array(100_000).fill(0) })).toHaveLength(1);
  });
});
