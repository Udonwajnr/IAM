'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { SelectField, TextField } from '@/components/ui/field';
import { Problem, problemOf } from '@/components/ui/problem';
import { useAction } from '@/hooks/use-action';

/** For `datetime-local`, which has no zone and means the one of this device. */
function toLocalInput(value) {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/**
 * Who needs a second factor, and from when.
 *
 * @param groups As `{ name, label, hint, value: { requirement, graceEndsAt }, options }`.
 * @param onSave Gets the body for the API, with one entry for each group.
 */
export function RequirementForm({ groups, isReadOnly, onSave }) {
  const [requirements, setRequirements] = useState(() =>
    Object.fromEntries(groups.map(({ name, value }) => [name, value.requirement])),
  );
  const { run, isPending, problem } = useAction((form) =>
    onSave(
      Object.fromEntries(
        groups.map(({ name }) => {
          const until = form.get(`${name}.graceEndsAt`);
          return [
            name,
            {
              requirement: requirements[name],
              graceEndsAt: until ? new Date(until).toISOString() : null,
            },
          ];
        }),
      ),
    ),
  );
  const paths = groups.map(({ name }) => `${name}.graceEndsAt`);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        run(new FormData(event.currentTarget));
      }}
    >
      <fieldset disabled={isReadOnly} className="max-w-xl space-y-6">
        <legend className="sr-only">Second factor</legend>
        <Problem problem={problem} fields={paths} />
        {groups.map(({ name, label, hint, value, options }) => (
          <div key={name} className="space-y-4">
            <SelectField
              label={label}
              hint={hint}
              value={requirements[name]}
              onChange={(event) => setRequirements({ ...requirements, [name]: event.target.value })}
              options={options}
            />
            {requirements[name] !== 'OPTIONAL' && (
              <TextField
                type="datetime-local"
                label="Not required before"
                name={`${name}.graceEndsAt`}
                isOptional
                defaultValue={toLocalInput(value.graceEndsAt)}
                hint="Gives people time to set it up. Left empty, it is required now, and whoever has none sets it up at the next sign-in."
                error={problemOf(problem, `${name}.graceEndsAt`)}
              />
            )}
          </div>
        ))}
        {!isReadOnly && (
          <Button type="submit" variant="primary" isPending={isPending}>
            Save changes
          </Button>
        )}
      </fieldset>
    </form>
  );
}
