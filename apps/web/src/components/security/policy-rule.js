/**
 * Between the conditions of the API and the rows of the editor. Only lists of
 * simple comparisons fit into rows. Everything else is edited as JSON.
 *
 * A row is `{ id, attribute, key, operator, value }`, with everything as text.
 * `key` is the name of a metadata field.
 */
const METADATA = '.metadata.';
const PLACEHOLDER = '<key>';
const FLEXIBLE = 'string, number or boolean';
const ORDER = ['gt', 'gte', 'lt', 'lte'];

let lastId = 0;
export const newRow = (row = {}) => {
  lastId += 1;
  return { id: lastId, attribute: '', key: '', operator: '', value: '', ...row };
};

export const needsKey = (attribute) => attribute.endsWith(PLACEHOLDER);

const toLocalInput = (value) => {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

/** Text of a flexible attribute. Quotes keep "42" a text. */
const isAmbiguous = (text) =>
  text.trim() !== text ||
  /^(true|false|".*")$/.test(text) ||
  (text !== '' && !Number.isNaN(Number(text)));

function readFlexible(text) {
  if (/^".*"$/.test(text)) return JSON.parse(text);
  if (text === 'true' || text === 'false') return text === 'true';
  return text !== '' && !Number.isNaN(Number(text)) ? Number(text) : text;
}

/** Which control a row needs: 'none', 'text', 'list', 'number', 'boolean' or 'datetime'. */
export function controlOf(type, operator) {
  if (!operator || operator.operand === 'none') return 'none';
  if (operator.operand !== 'same') return operator.operand;
  if (type === FLEXIBLE) return ORDER.includes(operator.name) ? 'number' : 'flexible';
  return type === 'string' ? 'text' : type;
}

function toRow(comparison, { attributes, operators }) {
  const { attribute: path, operator: name, value } = comparison;
  if (typeof path !== 'string' || 'valueFrom' in comparison) return null;
  const metadata = path.indexOf(METADATA);
  const attribute =
    metadata === -1 ? path : path.slice(0, metadata + METADATA.length) + PLACEHOLDER;
  const key = metadata === -1 ? '' : path.slice(metadata + METADATA.length);
  const type = attributes.find((one) => one.name === attribute)?.type;
  const operator = operators.find((one) => one.name === name);
  if (!type || !operator) return null;

  const row = { attribute, key, operator: name };
  switch (controlOf(type, operator)) {
    case 'none':
      return newRow(row);
    case 'list': {
      // One with commas or numbers in a flexible list would not come back the same.
      const isPlain = value.every(
        (item) =>
          !String(item).includes(',') &&
          String(item).trim() === String(item) &&
          item !== '' &&
          (typeof item === 'number' ? type === 'number' : type !== 'number'),
      );
      return isPlain ? newRow({ ...row, value: value.join(', ') }) : null;
    }
    case 'datetime':
      // Seconds would be lost.
      return new Date(value).getTime() % 60_000 === 0
        ? newRow({ ...row, value: toLocalInput(value) })
        : null;
    case 'flexible':
      return newRow({
        ...row,
        value:
          typeof value === 'string' && isAmbiguous(value) ? JSON.stringify(value) : String(value),
      });
    default:
      return newRow({ ...row, value: String(value) });
  }
}

/** @returns `{ mode, match, rows, json }` for the editor. */
export function toEditor(condition, catalog) {
  const json = JSON.stringify(condition, null, 2);
  if (condition === null) return { mode: 'ALWAYS', match: 'all', rows: [newRow()], json: '' };
  const match = condition.any ? 'any' : 'all';
  const comparisons = condition.any ?? condition.all ?? [condition];
  const rows = condition.not ? [null] : comparisons.map((one) => toRow(one, catalog));
  return rows.includes(null)
    ? { mode: 'JSON', match: 'all', rows: [newRow()], json }
    : { mode: 'ROWS', match, rows, json };
}

function readValue(control, text) {
  switch (control) {
    case 'number':
      return Number(text);
    case 'boolean':
      return text === 'true';
    case 'datetime':
      return new Date(text).toISOString();
    case 'flexible':
      return readFlexible(text);
    default:
      return text;
  }
}

function toComparison({ attribute, key, operator: name, value }, { attributes, operators }) {
  const type = attributes.find((one) => one.name === attribute)?.type;
  const control = controlOf(
    type,
    operators.find((one) => one.name === name),
  );
  const comparison = { attribute: attribute.replace(PLACEHOLDER, key.trim()), operator: name };
  if (control === 'none') return comparison;
  if (control !== 'list') return { ...comparison, value: readValue(control, value) };
  const items = value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  return { ...comparison, value: type === 'number' ? items.map(Number) : items };
}

/** The condition that the editor shows. Throws a `SyntaxError` for text that is not JSON. */
export function toCondition({ mode, match, rows, json }, catalog) {
  if (mode === 'ALWAYS') return null;
  if (mode === 'JSON') return JSON.parse(json);
  return { [match]: rows.map((row) => toComparison(row, catalog)) };
}
