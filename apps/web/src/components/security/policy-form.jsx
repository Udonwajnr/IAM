'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { CheckboxField, FieldGroup, SelectField, TextField } from '@/components/ui/field';
import { Problem, problemOf } from '@/components/ui/problem';
import { useAction } from '@/hooks/use-action';
import { ApiError } from '@/lib/api';
import { ConditionEditor } from './condition-editor';
import { ACTIONS, POLICY_USES } from './policy-options';
import { toCondition, toEditor } from './policy-rule';

const idOf = ({ domain, action }) => `${domain} ${action}`;

/**
 * Creates a policy, or changes the draft of one.
 *
 * @param policy Null for a new one. What it is about cannot be changed later.
 * @param catalog What policies can control, from the API.
 * @param onSubmit Gets the body for the API.
 */
export function PolicyForm({ policy, catalog, applications, submitLabel, isReadOnly, onSubmit }) {
  const [chosen, setChosen] = useState(() => idOf(policy ?? catalog.data[0]));
  const operation = catalog.data.find((one) => idOf(one) === chosen);
  const rules = { attributes: operation?.attributes ?? [], operators: catalog.operators };
  const [editor, setEditor] = useState(() => toEditor(policy ? policy.condition : null, rules));
  const isForApplication = operation?.domain === 'DATA_PLANE';

  const { run, isPending, problem } = useAction(async (form) => {
    let condition;
    try {
      condition = toCondition(editor, rules);
    } catch {
      throw new ApiError({
        code: 'VALIDATION_FAILED',
        message: 'The condition is not valid JSON.',
      });
    }
    const body = {
      name: form.get('name').trim(),
      description: form.get('description').trim() || null,
      effect: form.get('effect'),
      condition,
    };
    await onSubmit(
      policy
        ? { ...body, expectedRevision: policy.revision }
        : {
            ...body,
            key: form.get('key').trim(),
            domain: operation.domain,
            action: operation.action,
            applicationId: isForApplication ? form.get('applicationId') : null,
          },
    );
  });
  const conditionProblems =
    problem?.details.filter(({ path }) => path.startsWith('condition')) ?? [];
  const effect = policy?.effect ?? (operation?.policyUse === 'RESTRICTS' ? 'DENY' : 'ALLOW');

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        run(new FormData(event.currentTarget));
      }}
    >
      <fieldset disabled={isReadOnly} className="max-w-2xl space-y-6">
        <legend className="sr-only">Policy</legend>
        <Problem
          problem={problem}
          fields={['name', 'key', 'description', 'applicationId', 'condition']}
        />
        {!policy && (
          <SelectField
            label="What it controls"
            value={chosen}
            onChange={(event) => {
              setChosen(event.target.value);
              // The attributes are others now.
              setEditor(toEditor(null, rules));
            }}
            options={catalog.data.map((one) => ({
              value: idOf(one),
              label: ACTIONS[one.action] ?? one.action,
            }))}
            hint={POLICY_USES[operation.policyUse]}
            error={problemOf(problem, 'action')}
          />
        )}
        {!policy && isForApplication && (
          <SelectField
            label="Application"
            name="applicationId"
            required
            options={[
              { value: '', label: 'Choose an application' },
              ...applications.map(({ id, name }) => ({ value: id, label: name })),
            ]}
            hint="Its roles must have the permission profiles:read, which you create there."
            error={problemOf(problem, 'applicationId')}
          />
        )}
        <TextField
          label="Name"
          name="name"
          required
          maxLength={100}
          defaultValue={policy?.name}
          error={problemOf(problem, 'name')}
        />
        {!policy && (
          <TextField
            label="Key"
            name="key"
            required
            pattern="[a-z][a-z0-9_\-]*"
            title="Lowercase letters, digits, hyphens and underscores"
            hint="A short name for the API and the audit log. It cannot be changed later."
            error={problemOf(problem, 'key')}
          />
        )}
        <TextField
          label="Description"
          name="description"
          isOptional
          maxLength={500}
          defaultValue={policy?.description ?? ''}
          error={problemOf(problem, 'description')}
        />
        <FieldGroup label="Effect" key={chosen}>
          <CheckboxField
            type="radio"
            name="effect"
            value="ALLOW"
            defaultChecked={effect === 'ALLOW'}
            label="Allow"
            hint="Only for people whose roles include it. A policy never gives a permission."
          />
          <CheckboxField
            type="radio"
            name="effect"
            value="DENY"
            defaultChecked={effect === 'DENY'}
            label="Deny"
            hint="Wins over every Allow, for owners too."
          />
        </FieldGroup>
        <ConditionEditor
          catalog={rules}
          value={editor}
          onChange={setEditor}
          problems={conditionProblems}
        />
        {!isReadOnly && (
          <Button type="submit" variant="primary" isPending={isPending}>
            {submitLabel}
          </Button>
        )}
      </fieldset>
    </form>
  );
}
