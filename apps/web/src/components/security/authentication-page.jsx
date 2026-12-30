'use client';

import { useOrganization } from '@/components/dashboard/organization-provider';
import { TextLink } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { DetailList, Panel } from '@/components/ui/panel';
import { Loaded } from '@/components/ui/states';
import { useQuery } from '@/hooks/use-query';
import { formatDuration } from '@/lib/format';

const describe = ({ idleSeconds, absoluteSeconds }) =>
  idleSeconds >= absoluteSeconds
    ? `End after ${formatDuration(absoluteSeconds)}`
    : `End after ${formatDuration(idleSeconds)} without use, and after ${formatDuration(absoluteSeconds)} in any case`;

/** What is in force. The operator of the installation decides it, so there is nothing to save. */
export function AuthenticationPage() {
  const { api, can } = useOrganization();
  const settings = useQuery('settings', (signal) => api.authenticationSettings({ signal }));
  return (
    <>
      <PageHeader
        title="Authentication"
        description="The rules for passwords, sessions and tokens. Whoever operates this installation sets them for all organizations, so they cannot be changed here."
      />
      <Loaded query={settings} lines={8}>
        {({ password, tokens, sessions, secondFactor }) => (
          <div className="space-y-6">
            <Panel title="Passwords">
              <DetailList
                items={[
                  { label: 'Shortest length', value: `${password.minLength} characters` },
                  {
                    label: 'Other rules',
                    value:
                      'Common passwords and ones that contain the email address are refused. No mix of characters is asked for, because that makes passwords worse.',
                  },
                ]}
              />
            </Panel>
            <Panel title="Sessions">
              <DetailList
                items={[
                  { label: 'End users', value: describe(sessions.endUsers) },
                  { label: 'Sign-in page', value: describe(sessions.signInPage) },
                  { label: 'Members', value: describe(sessions.members) },
                ]}
              />
            </Panel>
            <Panel title="Tokens">
              <DetailList
                items={[
                  {
                    label: 'Access tokens',
                    value: `Valid for ${formatDuration(tokens.accessTokenSeconds)}`,
                  },
                  {
                    label: 'ID tokens',
                    value: `Valid for ${formatDuration(tokens.idTokenSeconds)}`,
                  },
                  {
                    label: 'Refresh tokens',
                    value:
                      'Work once. If one is used again, its session ends, because someone may have copied it.',
                  },
                ]}
              />
            </Panel>
            <Panel title="Second factor">
              <DetailList
                items={[
                  { label: 'Method', value: 'Authenticator app (TOTP)' },
                  {
                    label: 'Recovery codes',
                    value: `${secondFactor.recoveryCodeCount} for each person`,
                  },
                  {
                    label: 'Sensitive changes',
                    value: `Need a proof from the last ${formatDuration(secondFactor.stepUpSeconds)}`,
                  },
                  {
                    label: 'Who needs it',
                    value: can('mfa-policy:read') ? (
                      <TextLink href="/dashboard/security/mfa">Set for this organization</TextLink>
                    ) : (
                      'Set for this organization'
                    ),
                  },
                ]}
              />
            </Panel>
          </div>
        )}
      </Loaded>
    </>
  );
}
