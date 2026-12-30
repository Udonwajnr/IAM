'use client';

import { Dialog as RadixDialog } from 'radix-ui';
import { useState } from 'react';
import { Button } from './button';
import { CopyButton } from './copy';
import { CheckboxField } from './field';

/**
 * Shows a secret that the API returns only once. It cannot be closed by
 * accident, and the secret is gone from the page afterwards.
 *
 * @param values One or more, shown and copied together.
 */
export function SecretDialog({ title, description, label, values, savedLabel, onClose }) {
  const [isSaved, setIsSaved] = useState(false);
  const stay = (event) => event.preventDefault();
  return (
    <RadixDialog.Root open>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="bg-scrim fixed inset-0 z-40" />
        <RadixDialog.Content
          onEscapeKeyDown={stay}
          onPointerDownOutside={stay}
          onInteractOutside={stay}
          className="bg-surface text-ink shadow-raised fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg p-5 outline-none"
        >
          <RadixDialog.Title className="text-lg font-semibold [font-stretch:108%]">
            {title}
          </RadixDialog.Title>
          <RadixDialog.Description className="text-ink-soft mt-1 text-sm leading-relaxed">
            {description}
          </RadixDialog.Description>
          <div className="border-line bg-sunken mt-4 flex items-start justify-between gap-3 rounded-md border p-3">
            <ul
              aria-label={label}
              className={`min-w-0 flex-1 gap-x-6 gap-y-1.5 font-mono text-sm [overflow-wrap:anywhere] select-text ${values.length > 1 ? 'grid sm:grid-cols-2' : ''}`}
            >
              {values.map((value) => (
                <li key={value}>{value}</li>
              ))}
            </ul>
            <CopyButton value={values.join('\n')} label={label.toLowerCase()} />
          </div>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              onClose();
            }}
            className="mt-5 flex flex-wrap items-center justify-between gap-4"
          >
            <CheckboxField
              label={savedLabel}
              required
              checked={isSaved}
              onChange={(event) => setIsSaved(event.target.checked)}
            />
            <Button type="submit" variant="primary">
              Done
            </Button>
          </form>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
