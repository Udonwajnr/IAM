'use client';

import { useOrganization } from '@/components/dashboard/organization-provider';
import { Button, TextLink } from '@/components/ui/button';
import { CopyValue } from '@/components/ui/copy';
import { DetailList, Panel } from '@/components/ui/panel';
import { Time } from '@/components/ui/time';
import { useQuery } from '@/hooks/use-query';
import { getProviderMetadata } from '@/lib/api';
import { AUTH_METHODS, isPublicType } from './application-types';
import { useApplication } from './application-frame';
import { SecretPanel } from './secret-panel';

export function ApplicationOverview() {
  const { application } = useApplication();
  const { can } = useOrganization();
  const provider = useQuery('provider', (signal) => getProviderMetadata({ signal }));
  const { redirectUris, oidcScopes, grantTypes } = application;

  return (
    <>
      <Panel
        title="Client configuration"
        description="What your application needs to know."
        actions={<Button href="/dashboard/developers/docs/quickstart">Read the quickstart</Button>}
      >
        <DetailList
          items={[
            {
              label: 'Client ID',
              value: <CopyValue value={application.clientId} label="client ID" />,
            },
            {
              label: 'Issuer',
              value: provider.data ? (
                <CopyValue value={provider.data.issuer} label="issuer" />
              ) : (
                <span className="text-ink-soft">
                  {provider.error ? 'Could not be loaded' : 'Loading'}
                </span>
              ),
            },
            {
              label: 'Redirect URIs',
              value:
                redirectUris.length > 0 ? (
                  <ul className="space-y-1">
                    {redirectUris.map((uri) => (
                      <li key={uri}>
                        <CopyValue value={uri} label={uri} />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <>
                    None, so nobody can sign in yet.{' '}
                    {can('applications:manage-oauth') && (
                      <TextLink href={`/dashboard/applications/${application.id}/settings`}>
                        Add one
                      </TextLink>
                    )}
                  </>
                ),
            },
            {
              label: 'Proves who it is with',
              value: AUTH_METHODS[application.tokenEndpointAuthMethod],
            },
            {
              label: 'OpenID Connect',
              value: oidcScopes.length > 0 ? oidcScopes.join(', ') : 'Off',
            },
            {
              label: 'Refresh tokens',
              value: grantTypes.includes('REFRESH_TOKEN') ? 'Issued' : 'Not issued',
            },
            {
              label: 'Identifier of people',
              value:
                application.subjectType === 'PAIRWISE'
                  ? `Specific to ${application.sectorIdentifier}`
                  : 'The same for all your applications',
            },
            { label: 'Created', value: <Time value={application.createdAt} isExact /> },
            {
              label: 'Application ID',
              value: <CopyValue value={application.id} label="application ID" />,
            },
          ]}
        />
      </Panel>
      {!isPublicType(application.applicationType) && <SecretPanel />}
    </>
  );
}
