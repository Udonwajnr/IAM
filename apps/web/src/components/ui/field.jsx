'use client';

import { useId } from 'react';

const CONTROL =
  'block w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-soft aria-invalid:border-engrave-rose disabled:bg-sunken disabled:text-ink-soft';
const LINE = `${CONTROL} h-9`;

/** Connects a control with its label, its hint and what is wrong with it. */
function Field({ label, hint, error, isOptional, children }) {
  const id = useId();
  const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ');
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
        {isOptional && <span className="text-ink-soft font-normal"> (optional)</span>}
      </label>
      <div className="mt-1.5">
        {children({
          id,
          'aria-invalid': error ? true : undefined,
          'aria-describedby': described || undefined,
        })}
      </div>
      {hint && (
        <p id={`${id}-hint`} className="text-ink-soft mt-1.5 text-[0.8125rem] leading-snug">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-engrave-rose mt-1.5 text-[0.8125rem] font-medium">
          {error}
        </p>
      )}
    </div>
  );
}

export function TextField({ label, hint, error, isOptional, ...props }) {
  return (
    <Field {...{ label, hint, error, isOptional }}>
      {(ids) => <input type="text" autoComplete="off" {...props} {...ids} className={LINE} />}
    </Field>
  );
}

export function TextAreaField({ label, hint, error, isOptional, isCode = false, ...props }) {
  return (
    <Field {...{ label, hint, error, isOptional }}>
      {(ids) => (
        <textarea
          rows={4}
          spellCheck={!isCode}
          {...props}
          {...ids}
          className={`${CONTROL} py-2 leading-relaxed ${isCode ? 'font-mono text-[0.8125rem]' : ''}`}
        />
      )}
    </Field>
  );
}

/** @param options As `{ value, label }`. */
export function SelectField({ label, hint, error, isOptional, options, ...props }) {
  return (
    <Field {...{ label, hint, error, isOptional }}>
      {(ids) => <Select options={options} {...props} {...ids} />}
    </Field>
  );
}

/** Without a visible label, for filters. Needs an `aria-label`. */
export function Select({ options, ...props }) {
  return (
    <select {...props} className={`${LINE} pr-8`}>
      {options.map(({ value, label }) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </select>
  );
}

export function CheckboxField({ label, hint, type = 'checkbox', ...props }) {
  const id = useId();
  return (
    <div className="flex items-start gap-2.5">
      <input
        type={type}
        id={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        {...props}
        className="accent-ink dark:accent-engrave-teal mt-0.5 size-[1.125rem] shrink-0"
      />
      <div className="min-w-0 text-sm">
        <label htmlFor={id} className="font-medium [overflow-wrap:anywhere]">
          {label}
        </label>
        {hint && (
          <p id={`${id}-hint`} className="text-ink-soft mt-0.5 leading-snug">
            {hint}
          </p>
        )}
      </div>
    </div>
  );
}

/** Several checkboxes or radio buttons that answer one question. */
export function FieldGroup({ label, hint, error, children }) {
  const id = useId();
  return (
    <fieldset aria-describedby={error ? id : undefined}>
      <legend className="text-sm font-medium">{label}</legend>
      {hint && <p className="text-ink-soft mt-1 text-[0.8125rem] leading-snug">{hint}</p>}
      <div className="mt-2.5 space-y-3">{children}</div>
      {error && (
        <p id={id} className="text-engrave-rose mt-1.5 text-[0.8125rem] font-medium">
          {error}
        </p>
      )}
    </fieldset>
  );
}
