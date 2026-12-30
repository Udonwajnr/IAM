import { z } from 'zod';

/**
 * The language of policy conditions: comparisons, joined by `all`, `any` and
 * `not`. It is data, never code. `validateCondition` decides what may be
 * stored and activated, and `evaluateCondition` answers it for one request.
 */

export const CONDITION_LIMITS = Object.freeze({
  /** Of nested groups. A comparison inside no group has depth 1. */
  depth: 5,
  /** Comparisons and groups together. */
  nodes: 50,
  listItems: 100,
  textLength: 500,
});

/** Types of attributes. Values are never converted from one to another. */
export const TYPES = Object.freeze({
  STRING: 'string',
  NUMBER: 'number',
  BOOLEAN: 'boolean',
  DATETIME: 'datetime',
  STRING_LIST: 'list of strings',
  /** A string, number or boolean, known only when a value is present. */
  ANY: 'string, number or boolean',
});

const { STRING, NUMBER, BOOLEAN, DATETIME, STRING_LIST, ANY } = TYPES;

/** The third answer, besides true and false: it cannot be known. */
export const UNKNOWN = null;

const compareText = (compare) => (left, right) =>
  // An empty text is part of every text, so a blank value would match anything.
  left.type === STRING && right.type === STRING && right.value !== ''
    ? compare(left.value, right.value)
    : UNKNOWN;

const compareOrder = (compare) => (left, right) =>
  left.type === right.type && [NUMBER, DATETIME].includes(left.type)
    ? compare(left.value, right.value)
    : UNKNOWN;

const isEqual = (left, right) =>
  left.type === right.type && left.type !== STRING_LIST ? left.value === right.value : UNKNOWN;

function isIn(left, right) {
  if (!Array.isArray(right.value)) return UNKNOWN;
  if (!right.value.every((item) => typeof item === left.type)) return UNKNOWN;
  return right.value.includes(left.value);
}

const negate = (answer) => (answer === UNKNOWN ? UNKNOWN : !answer);

/**
 * `types` are the attributes that an operator works on. `operand` is what it
 * compares with: a value of the same type, a list of them, or text. `answer`
 * gets two present values as `{ type, value }`.
 */
export const OPERATORS = Object.freeze({
  eq: {
    types: [STRING, NUMBER, BOOLEAN, DATETIME, ANY],
    operand: 'same',
    answer: isEqual,
    meaning: 'Equals. Text is compared exactly, including capitals',
  },
  neq: {
    types: [STRING, NUMBER, BOOLEAN, DATETIME, ANY],
    operand: 'same',
    answer: (left, right) => negate(isEqual(left, right)),
    meaning: 'Is present and differs',
  },
  in: {
    types: [STRING, NUMBER, ANY],
    operand: 'list',
    answer: isIn,
    meaning: 'Is one of a list',
  },
  not_in: {
    types: [STRING, NUMBER, ANY],
    operand: 'list',
    answer: (left, right) => negate(isIn(left, right)),
    meaning: 'Is present and not in a list',
  },
  contains: {
    types: [STRING, STRING_LIST, ANY],
    operand: 'text',
    answer: (left, right) =>
      left.type === STRING_LIST && right.type === STRING
        ? left.value.includes(right.value)
        : compareText((text, part) => text.includes(part))(left, right),
    meaning: 'A list has the item, or a text has the part',
  },
  starts_with: {
    types: [STRING, ANY],
    operand: 'text',
    answer: compareText((text, part) => text.startsWith(part)),
    meaning: 'Text begins with',
  },
  ends_with: {
    types: [STRING, ANY],
    operand: 'text',
    answer: compareText((text, part) => text.endsWith(part)),
    meaning: 'Text ends with',
  },
  gt: {
    types: [NUMBER, DATETIME, ANY],
    operand: 'same',
    answer: compareOrder((left, right) => left > right),
    meaning: 'Greater, or later',
  },
  gte: {
    types: [NUMBER, DATETIME, ANY],
    operand: 'same',
    answer: compareOrder((left, right) => left >= right),
    meaning: 'Greater or equal, or not earlier',
  },
  lt: {
    types: [NUMBER, DATETIME, ANY],
    operand: 'same',
    answer: compareOrder((left, right) => left < right),
    meaning: 'Less, or earlier',
  },
  lte: {
    types: [NUMBER, DATETIME, ANY],
    operand: 'same',
    answer: compareOrder((left, right) => left <= right),
    meaning: 'Less or equal, or not later',
  },
  exists: {
    types: Object.values(TYPES),
    operand: 'none',
    answer: (left) => left !== null,
    meaning: 'Has a value',
  },
  not_exists: {
    types: Object.values(TYPES),
    operand: 'none',
    answer: (left) => left === null,
    meaning: 'Is missing or null',
  },
});

// --- Validation ------------------------------------------------------------

const literalText = z.string().max(CONDITION_LIMITS.textLength);
const datetime = z.iso.datetime({ offset: true });
const LITERALS = {
  [STRING]: literalText,
  [NUMBER]: z.number(),
  [BOOLEAN]: z.boolean(),
  [DATETIME]: datetime,
  [ANY]: z.union([literalText, z.number(), z.boolean()]),
};
const listOf = (item) => z.array(item).min(1).max(CONDITION_LIMITS.listItems);
const nonEmptyText = literalText.min(1);

/** The schema for a literal next to an attribute of `type`. */
function literalSchema({ operand }, operator, type) {
  if (operand === 'text') return nonEmptyText;
  if (operand === 'list') {
    if (type === ANY) return z.union([listOf(literalText), listOf(z.number())]);
    return listOf(LITERALS[type]);
  }
  // Order has no meaning for text, whatever a flexible attribute turns out to be.
  if (type === ANY && !['eq', 'neq'].includes(operator)) return LITERALS[NUMBER];
  return LITERALS[type];
}

/** Whether two attributes could ever be compared with an operator. */
function canCompare({ operand }, type, otherType) {
  if (operand === 'list') return otherType === STRING_LIST && type !== NUMBER;
  if (operand === 'text') return [STRING, ANY].includes(otherType);
  if (otherType === STRING_LIST) return false;
  const isFlexible = (a, b) => a === ANY && b !== DATETIME;
  return type === otherType || isFlexible(type, otherType) || isFlexible(otherType, type);
}

const isPlainObject = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Finds every problem in a condition, as `{ path, message }`.
 *
 * @param typeOf Returns the type of an attribute by its path, or undefined for
 *   one that the policy cannot use.
 */
export function validateCondition(condition, { typeOf }) {
  const issues = [];
  let nodes = 0;
  const report = (path, message) => issues.push({ path: path.join('.'), message });

  function checkComparison(node, path) {
    const { attribute, operator: name, ...rest } = node;
    const type = typeof attribute === 'string' ? typeOf(attribute) : undefined;
    if (!type) report([...path, 'attribute'], 'Not an attribute that this policy can use');
    const operator = Object.hasOwn(OPERATORS, name) ? OPERATORS[name] : undefined;
    if (!operator) report([...path, 'operator'], 'Not a supported operator');
    for (const field of Object.keys(rest)) {
      if (!['value', 'valueFrom'].includes(field)) report([...path, field], 'Unknown field');
    }
    if (!type || !operator) return;

    if (!operator.types.includes(type)) {
      report([...path, 'operator'], `Cannot be used on an attribute that is a ${type}`);
      return;
    }
    const given = ['value', 'valueFrom'].filter((field) => Object.hasOwn(rest, field));
    if (operator.operand === 'none') {
      if (given.length > 0) report([...path, given[0]], 'This operator takes no value');
      return;
    }
    if (given.length !== 1) {
      report(path, 'Needs either a value or valueFrom');
    } else if (given[0] === 'value') {
      const result = literalSchema(operator, name, type).safeParse(rest.value);
      if (!result.success) {
        report([...path, 'value'], `Not a valid value for ${name} on a ${type}`);
      }
    } else {
      const otherType = typeof rest.valueFrom === 'string' ? typeOf(rest.valueFrom) : undefined;
      if (!otherType) {
        report([...path, 'valueFrom'], 'Not an attribute that this policy can use');
      } else if (!canCompare(operator, type, otherType)) {
        report([...path, 'valueFrom'], `A ${type} cannot be compared with a ${otherType}`);
      }
    }
  }

  function check(node, path, depth) {
    // Both limits stop the recursion, whatever the input looks like.
    nodes += 1;
    if (nodes > CONDITION_LIMITS.nodes) return;
    if (depth > CONDITION_LIMITS.depth) {
      report(path, `Must not be nested deeper than ${CONDITION_LIMITS.depth} levels`);
      return;
    }
    if (!isPlainObject(node)) {
      report(path, 'Must be an object');
      return;
    }
    const fields = Object.keys(node);
    const group = ['all', 'any', 'not'].find((name) => fields.includes(name));
    if (!group) {
      checkComparison(node, path);
    } else if (fields.length > 1) {
      report(path, `"${group}" must be the only field here`);
    } else if (group === 'not') {
      check(node.not, [...path, 'not'], depth + 1);
    } else if (!Array.isArray(node[group]) || node[group].length === 0) {
      report([...path, group], 'Must be a list with at least one condition');
    } else {
      for (const [index, child] of node[group].entries()) {
        if (nodes > CONDITION_LIMITS.nodes) return;
        check(child, [...path, group, index], depth + 1);
      }
    }
  }

  // Null is a deliberate "always". Undefined is a mistake.
  if (condition !== null) check(condition, ['condition'], 1);
  if (nodes > CONDITION_LIMITS.nodes) {
    return [
      {
        path: 'condition',
        message: `Must not have more than ${CONDITION_LIMITS.nodes} comparisons and groups`,
      },
    ];
  }
  return issues;
}

// --- Evaluation ------------------------------------------------------------

/** A present value with its type, or null when it is missing or unusable. */
function toOperand(value) {
  if (value instanceof Date) return { type: DATETIME, value: value.getTime() };
  if (Array.isArray(value)) return { type: STRING_LIST, value };
  if ([STRING, NUMBER, BOOLEAN].includes(typeof value)) return { type: typeof value, value };
  return null;
}

/** JSON has no dates, so a literal takes that type from what it is compared with. */
const toLiteral = (value, left) =>
  toOperand(left?.type === DATETIME && typeof value === 'string' ? new Date(value) : value);

function compare({ attribute, operator: name, value, valueFrom }, resolve) {
  const operator = OPERATORS[name];
  const left = toOperand(resolve(attribute));
  if (operator.operand === 'none') return operator.answer(left);
  const right = valueFrom === undefined ? toLiteral(value, left) : toOperand(resolve(valueFrom));
  return left && right ? operator.answer(left, right) : UNKNOWN;
}

/**
 * Answers a valid condition with true, false or `UNKNOWN`. A comparison is
 * unknown when a value is missing, null or of another type, and `not` keeps it
 * unknown. So a missing value never becomes true by being negated. The caller
 * decides what unknown means: see `evaluatePolicies`.
 *
 * @param resolve Returns the value of an attribute by its path.
 */
export function evaluateCondition(condition, resolve) {
  if (condition === null) return true;
  if (condition.not) return negate(evaluateCondition(condition.not, resolve));
  const { all, any } = condition;
  if (!all && !any) return compare(condition, resolve);

  const answers = (all ?? any).map((child) => evaluateCondition(child, resolve));
  const decisive = Boolean(any);
  if (answers.includes(decisive)) return decisive;
  return answers.includes(UNKNOWN) ? UNKNOWN : !decisive;
}
