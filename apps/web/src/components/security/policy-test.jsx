'use client';

import { useState } from 'react';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { Button } from '@/components/ui/button';
import { SelectField, TextField } from '@/components/ui/field';
import { Panel } from '@/components/ui/panel';
import { Problem } from '@/components/ui/problem';
import { Loaded } from '@/components/ui/states';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';
import { ApiError } from '@/lib/api';
import { nameOf } from '@/lib/format';
import { ACTIONS, EFFECTS, POLICY_OUTCOMES, REASONS } from './policy-options';

const ALL = { limit: 100 };
const NOTHING = { data: [] };

/** Asks the API how it would decide, without doing anything. */
export function PolicyTest() {
  const { api, can } = useOrganization();
  const options = useQuery('policy-test', async (signal) => {
    const [catalog, members, applications, connections] = await Promise.all([
      api.policies.operations({ signal }),
      can('members:read') ? api.members.list(ALL, { signal }) : NOTHING,
      can('applications:read') ? api.applications.list(ALL, { signal }) : NOTHING,
      can('sso-connections:read') ? api.ssoConnections.list(ALL, { signal }) : NOTHING,
    ]);
    return {
      operations: catalog.data,
      members: members.data,
      applications: applications.data,
      connections: connections.data,
    };
  });
  return (
    <Panel
      title="Test a decision"
      description="Shows how IdentityHub decides right now, from roles and active policies. Nothing is changed."
    >
      <Loaded query={options}>{(data) => <TestForm {...data} />}</Loaded>
    </Panel>
  );
}

const choices = (label, records, toLabel) => [
  { value: '', label },
  ...records.map((one) => ({ value: one.id, label: toLabel(one) })),
];

function TestForm({ operations, members, applications, connections }) {
  const { api } = useOrganization();
  const [action, setAction] = useState(operations[0].action);
  const [answer, setAnswer] = useState(null);
  const { domain, resourceType } = operations.find((one) => one.action === action);
  const isAboutEndUser = ['end_user', 'profile'].includes(resourceType);

  async function findEndUser(email) {
    const { data } = await api.endUsers.list({ search: email, limit: 100 });
    const found = data.find((one) => one.email.toLowerCase() === email.toLowerCase());
    if (!found) {
      throw new ApiError({ code: 'NOT_FOUND', message: `There is no end user with ${email}.` });
    }
    return found.id;
  }

  const { run, isPending, problem } = useAction(async (form) => {
    setAnswer(null);
    const resourceId = isAboutEndUser
      ? await findEndUser(form.get('resourceEmail').trim())
      : form.get('resourceId');
    setAnswer(
      await api.policies.evaluate({
        domain,
        action,
        resourceId,
        ...(domain === 'CONTROL_PLANE'
          ? { membershipId: form.get('membershipId') }
          : {
              applicationId: form.get('applicationId'),
              endUserId: await findEndUser(form.get('subjectEmail').trim()),
            }),
      }),
    );
  });

  return (
    <>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          run(new FormData(event.currentTarget));
        }}
        className="space-y-5"
      >
        <Problem problem={problem} />
        <div className="grid items-start gap-5 sm:grid-cols-2">
          <SelectField
            label="Action"
            value={action}
            onChange={(event) => {
              setAction(event.target.value);
              setAnswer(null);
            }}
            options={operations.map((one) => ({
              value: one.action,
              label: ACTIONS[one.action] ?? one.action,
            }))}
          />
          {domain === 'CONTROL_PLANE' ? (
            <SelectField
              label="Member"
              name="membershipId"
              required
              options={choices('Choose a member', members, ({ user }) => nameOf(user))}
            />
          ) : (
            <>
              <SelectField
                label="Application"
                name="applicationId"
                required
                options={choices('Choose an application', applications, ({ name }) => name)}
              />
              <TextField
                label="Email of the end user who asks"
                name="subjectEmail"
                type="email"
                required
              />
            </>
          )}
          {isAboutEndUser ? (
            <TextField
              key="email"
              label="Email of the end user it is about"
              name="resourceEmail"
              type="email"
              required
            />
          ) : (
            <SelectField
              key={resourceType}
              label={resourceType === 'application' ? 'Application' : 'Connection'}
              name="resourceId"
              required
              options={choices(
                'Choose one',
                resourceType === 'application' ? applications : connections,
                ({ name }) => name,
              )}
            />
          )}
        </div>
        <Button type="submit" isPending={isPending}>
          Test decision
        </Button>
      </form>
      <div role="status">{answer && <Answer answer={answer} />}</div>
    </>
  );
}

function Answer({ answer: { decision, reason, policies } }) {
  const isAllowed = decision === 'ALLOW';
  return (
    <div
      className={`mt-5 rounded-md px-4 py-3 text-sm ${isAllowed ? 'bg-teal-wash' : 'bg-rose-wash'}`}
    >
      <p className="font-semibold">{isAllowed ? 'Allowed' : 'Denied'}</p>
      <p className="mt-0.5">{REASONS[reason]}</p>
      {policies.length > 0 && (
        <ul className="mt-2 list-disc pl-5">
          {policies.map(({ id, key, version, effect, outcome, isDeciding }) => (
            <li key={id}>
              {key}, version {version} ({EFFECTS[effect]}): {POLICY_OUTCOMES[outcome].toLowerCase()}
              {isDeciding && ', and decides'}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
