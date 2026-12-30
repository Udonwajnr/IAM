import { X } from 'lucide-react';
import { Select } from './field';

export const FilterBar = ({ children }) => (
  <div className="border-line flex flex-wrap items-end gap-2 border-b px-5 py-3">{children}</div>
);

/** @param options The possible values, as `[value, label]`. */
export function FilterSelect({ label, value, onChange, options }) {
  return (
    <div className="max-sm:flex-1 max-sm:basis-36">
      <Select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        options={[
          { value: '', label },
          ...options.map(([key, text]) => ({ value: key, label: text })),
        ]}
      />
    </div>
  );
}

export function FilterDate({ label, value, onChange, ...props }) {
  return (
    <label className="text-ink-soft flex items-center gap-2 text-sm max-sm:flex-1">
      {label}
      <input
        type="date"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        {...props}
        className="border-line-strong bg-surface text-ink h-9 min-w-0 rounded-md border px-2.5 text-sm max-sm:flex-1"
      />
    </label>
  );
}

/** A filter that came with a link. It can only be removed. */
export function FilterChip({ label, value, onRemove }) {
  return (
    <span className="bg-line/60 inline-flex max-w-full items-center gap-1.5 rounded-md py-1 pr-1 pl-2.5 text-[0.8125rem]">
      <span className="min-w-0 truncate">
        {label}: <span className="font-medium">{value}</span>
      </span>
      <button
        type="button"
        aria-label={`Remove the filter ${label}`}
        onClick={onRemove}
        className="hover:bg-line inline-flex size-6 items-center justify-center rounded-sm"
      >
        <X aria-hidden="true" className="size-3.5" />
      </button>
    </span>
  );
}
