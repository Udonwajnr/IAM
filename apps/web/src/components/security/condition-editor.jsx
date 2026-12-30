'use client';

import { Plus, X } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/button';
import { CheckboxField, FieldGroup, Select, TextAreaField } from '@/components/ui/field';
import { controlOf, needsKey, newRow, toCondition } from './policy-rule';

const MODES = [
  ['ALWAYS', 'Always'],
  ['ROWS', 'When these comparisons are true'],
  ['JSON', 'A condition written as JSON, for nested groups'],
];
const INPUT =
  'border-line-strong bg-surface h-9 w-full min-w-0 rounded-md border px-3 text-sm disabled:bg-sunken';
const HINTS = {
  list: 'one, two, three',
  flexible: 'Text, a number, true or false',
};

/**
 * @param catalog The attributes of the chosen action and all operators.
 * @param value The state from `toEditor`.
 * @param problems What the API found, as `{ path, message }`.
 */
export function ConditionEditor({ catalog, value, onChange, problems }) {
  const { mode, match, rows, json } = value;

  function choose(next) {
    if (next !== 'JSON' || mode !== 'ROWS') return onChange({ ...value, mode: next });
    const isComplete = rows.every(({ attribute, operator }) => attribute && operator);
    const written = isComplete ? JSON.stringify(toCondition(value, catalog), null, 2) : json;
    return onChange({ ...value, mode: next, json: written });
  }

  return (
    <div className="space-y-4">
      <FieldGroup label="When it applies">
        {MODES.map(([key, label]) => (
          <CheckboxField
            key={key}
            type="radio"
            name="mode"
            label={label}
            checked={mode === key}
            onChange={() => choose(key)}
          />
        ))}
      </FieldGroup>
      {mode === 'ROWS' && (
        <Rows
          catalog={catalog}
          match={match}
          rows={rows}
          onChange={(changes) => onChange({ ...value, ...changes })}
        />
      )}
      {mode === 'JSON' && (
        <TextAreaField
          isCode
          label="Condition"
          rows={12}
          required
          value={json}
          onChange={(event) => onChange({ ...value, json: event.target.value })}
        />
      )}
      {problems.length > 0 && (
        <ul className="text-engrave-rose space-y-1 text-[0.8125rem] font-medium">
          {problems.map(({ path, message }) => (
            <li key={path + message} className="[overflow-wrap:anywhere]">
              {describePath(path, mode)}
              {message}
            </li>
          ))}
        </ul>
      )}
      {mode !== 'ALWAYS' && <Attributes catalog={catalog} />}
    </div>
  );
}

/** "condition.all.1.value" is the second comparison. */
function describePath(path, mode) {
  const row = mode === 'ROWS' ? /^condition\.(?:all|any)\.(\d+)/.exec(path) : null;
  if (row) return `Comparison ${Number(row[1]) + 1}: `;
  return path === 'condition' ? '' : `${path}: `;
}

function Rows({ catalog, match, rows, onChange }) {
  const change = (id, changes) =>
    onChange({ rows: rows.map((row) => (row.id === id ? { ...row, ...changes } : row)) });
  return (
    <div className="space-y-3">
      {rows.length > 1 && (
        <div className="max-w-xs">
          <Select
            aria-label="How the comparisons are joined"
            value={match}
            onChange={(event) => onChange({ match: event.target.value })}
            options={[
              { value: 'all', label: 'All of them must be true' },
              { value: 'any', label: 'One of them must be true' },
            ]}
          />
        </div>
      )}
      <ol className="space-y-3">
        {rows.map((row, index) => (
          <li key={row.id}>
            <Row
              catalog={catalog}
              row={row}
              number={index + 1}
              onChange={(changes) => change(row.id, changes)}
              onRemove={
                rows.length > 1
                  ? () => onChange({ rows: rows.filter(({ id }) => id !== row.id) })
                  : null
              }
            />
          </li>
        ))}
      </ol>
      <Button size="sm" icon={Plus} onClick={() => onChange({ rows: [...rows, newRow()] })}>
        Add comparison
      </Button>
    </div>
  );
}

function Row({ catalog: { attributes, operators }, row, number, onChange, onRemove }) {
  const type = attributes.find(({ name }) => name === row.attribute)?.type;
  const usable = operators.filter(({ types }) => types.includes(type));
  const operator = usable.find(({ name }) => name === row.operator);
  const control = controlOf(type, operator);

  function chooseAttribute(name) {
    const next = attributes.find((one) => one.name === name)?.type;
    const canKeep = operators.find((one) => one.name === row.operator)?.types.includes(next);
    onChange({ attribute: name, value: '', ...(!canKeep && { operator: next ? 'eq' : '' }) });
    // A list has no "equals".
    const fallback = operators.find(({ types }) => types.includes(next));
    if (!canKeep && next && !operators.find((one) => one.name === 'eq').types.includes(next)) {
      onChange({ attribute: name, value: '', operator: fallback.name });
    }
  }

  return (
    <fieldset className="border-line grid gap-2 rounded-md border p-3 sm:grid-cols-[1fr_1fr_auto]">
      <legend className="sr-only">Comparison {number}</legend>
      <Select
        aria-label="Attribute"
        required
        value={row.attribute}
        onChange={(event) => chooseAttribute(event.target.value)}
        options={[
          { value: '', label: 'Choose an attribute' },
          ...attributes.map(({ name }) => ({ value: name, label: name })),
        ]}
      />
      <Select
        aria-label="Operator"
        required
        value={row.operator}
        disabled={!type}
        onChange={(event) => onChange({ operator: event.target.value, value: '' })}
        options={[
          { value: '', label: 'Choose an operator' },
          ...usable.map(({ name, meaning }) => ({ value: name, label: meaning })),
        ]}
      />
      <div className="max-sm:row-start-1 max-sm:justify-self-end">
        {onRemove && (
          <IconButton label={`Remove comparison ${number}`} icon={X} onClick={onRemove} />
        )}
      </div>
      {needsKey(row.attribute) && (
        <input
          aria-label="Name of the metadata field"
          placeholder="Name of the field, such as team"
          required
          pattern="[A-Za-z][\w.\-]{0,39}"
          title="Starts with a letter. Letters, digits, dots, hyphens and underscores"
          value={row.key}
          onChange={(event) => onChange({ key: event.target.value })}
          className={INPUT}
        />
      )}
      {control === 'boolean' && (
        <Select
          aria-label="Value"
          required
          value={row.value}
          onChange={(event) => onChange({ value: event.target.value })}
          options={[
            { value: '', label: 'Choose a value' },
            { value: 'true', label: 'Yes' },
            { value: 'false', label: 'No' },
          ]}
        />
      )}
      {!['none', 'boolean'].includes(control) && (
        <input
          aria-label={control === 'list' ? 'Values, separated by commas' : 'Value'}
          type={{ number: 'number', datetime: 'datetime-local' }[control] ?? 'text'}
          step={control === 'number' ? 'any' : undefined}
          placeholder={HINTS[control] ?? 'Value'}
          required
          maxLength={500}
          value={row.value}
          onChange={(event) => onChange({ value: event.target.value })}
          className={INPUT}
        />
      )}
    </fieldset>
  );
}

function Attributes({ catalog: { attributes, operators } }) {
  return (
    <details className="border-line rounded-md border px-4 py-3 text-sm">
      <summary className="cursor-pointer font-medium">Attributes and operators</summary>
      <p className="text-ink-soft mt-2 leading-relaxed">
        The values come from the records of IdentityHub, never from the request. If one is missing,
        a comparison is neither true nor false: an Allow policy then does not allow, and a Deny
        policy denies.
      </p>
      <div className="mt-3 grid gap-x-8 gap-y-4 sm:grid-cols-2">
        <dl>
          {attributes.map(({ name, type }) => (
            <div key={name} className="py-1">
              <dt className="font-mono text-[0.8125rem] [overflow-wrap:anywhere]">{name}</dt>
              <dd className="text-ink-soft">{type}</dd>
            </div>
          ))}
        </dl>
        <dl>
          {operators.map(({ name, meaning }) => (
            <div key={name} className="py-1">
              <dt className="font-mono text-[0.8125rem]">{name}</dt>
              <dd className="text-ink-soft">{meaning}</dd>
            </div>
          ))}
        </dl>
      </div>
    </details>
  );
}
