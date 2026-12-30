'use client';

import { TextLink } from '@/components/ui/button';
import { CopyValue } from '@/components/ui/copy';
import { PageHeader } from '@/components/ui/page-header';
import { DetailList, Panel } from '@/components/ui/panel';
import { Loaded } from '@/components/ui/states';
import { useQuery } from '@/hooks/use-query';
import { API_URL, getProviderMetadata } from '@/lib/api';

const ENDPOINTS = [
  ['issuer', 'Issuer'],
  ['authorization_endpoint', 'Authorization'],
  ['token_endpoint', 'Token'],
  ['userinfo_endpoint', 'UserInfo'],
  ['jwks_uri', 'Signing keys (JWKS)'],
  ['revocation_endpoint', 'Revocation'],
  ['introspection_endpoint', 'Introspection'],
];
const SUPPORTED = [
  ['response_types_supported', 'Response types'],
  ['grant_types_supported', 'Grant types'],
  ['code_challenge_methods_supported', 'PKCE methods'],
  ['token_endpoint_auth_methods_supported', 'Client authentication'],
  ['scopes_supported', 'Scopes'],
  ['claims_supported', 'Claims'],
  ['subject_types_supported', 'Subject types'],
  ['id_token_signing_alg_values_supported', 'ID token signatures'],
  ['prompt_values_supported', 'Prompt values'],
];

/** Everything on it comes from the discovery document, so it says what is true. */
export function OAuthPage() {
  const provider = useQuery('provider', (signal) => getProviderMetadata({ signal }));
  return (
    <>
      <PageHeader
        title="OAuth and OIDC"
        description="The addresses and abilities of IdentityHub as an OAuth 2.0 and OpenID Connect provider. They are the same for all applications."
      />
      <div className="space-y-6">
        <Panel
          title="Endpoints"
          description="Most libraries need only the issuer, and find the rest themselves."
          actions={
            <TextLink href={`${API_URL}/.well-known/openid-configuration`}>
              Discovery document
            </TextLink>
          }
        >
          <Loaded query={provider} lines={7}>
            {(metadata) => (
              <DetailList
                items={ENDPOINTS.map(([name, label]) => ({
                  label,
                  value: <CopyValue value={metadata[name]} label={label} />,
                }))}
              />
            )}
          </Loaded>
        </Panel>
        {provider.data && (
          <Panel title="Supported">
            <DetailList
              items={SUPPORTED.filter(([name]) => provider.data[name]).map(([name, label]) => ({
                label,
                value: provider.data[name].join(', '),
              }))}
            />
          </Panel>
        )}
      </div>
    </>
  );
}
