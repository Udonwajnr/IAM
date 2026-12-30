'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { StatusBadge } from '@/components/ui/badge';
import { Button, TextLink } from '@/components/ui/button';
import { CopyValue } from '@/components/ui/copy';
import { ConfirmDialog } from '@/components/ui/dialog';
import { PageHeader } from '@/components/ui/page-header';
import { DetailList, Panel } from '@/components/ui/panel';
import { Problem } from '@/components/ui/problem';
import { Loaded } from '@/components/ui/states';
import { Time } from '@/components/ui/time';
import { useToast } from '@/components/ui/toast';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';
import { describeAction } from '@/lib/format';
import { saveFile } from '@/lib/navigation';
import { SsoConnectionForm } from './sso-connection-form';
import { PROVIDER_TYPES } from './sso-options';

const TRAIL = [{ href: '/dashboard/security/sso', label: 'Single sign-on' }];

export function SsoConnectionPage({ connectionId }) {
  const { api } = useOrganization();
  const connection = useQuery(`connection ${connectionId}`, (signal) =>
    api.ssoConnections.get(connectionId, { signal }),
  );
  if (!connection.data) {
    return (
      <>
        <PageHeader title="Connection" trail={TRAIL} />
        <Panel isFlush>
          <Loaded query={connection} />
        </Panel>
      </>
    );
  }
  return <Connection connection={connection.data} onChanged={connection.setData} />;
}

function Connection({ connection, onChanged }) {
  const { api, can } = useOrganization();
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(null);
  const close = () => setOpen(null);
  const { id, name, status } = connection;
  const isActive = status === 'ACTIVE';
  const canManage = can('sso-connections:manage');

  return (
    <>
      <PageHeader
        title={name}
        trail={TRAIL}
        badge={<StatusBadge status={status} />}
        description={`${PROVIDER_TYPES[connection.providerType]}, over ${connection.protocol === 'OIDC' ? 'OpenID Connect' : 'SAML 2.0'}.`}
        actions={
          canManage && (
            <>
              {isActive ? (
                <Button onClick={() => setOpen('disable')}>Disable</Button>
              ) : (
                <Button variant="primary" onClick={() => setOpen('activate')}>
                  Activate
                </Button>
              )}
              {!isActive && (
                <Button variant="danger" onClick={() => setOpen('delete')}>
                  Delete
                </Button>
              )}
            </>
          )
        }
      />
      <div className="space-y-6">
        <ProviderSide connection={connection} />
        <SsoConnectionForm
          key={connection.updatedAt}
          connection={connection}
          isReadOnly={!canManage}
          onSaved={(changed) => {
            onChanged(changed);
            toast('Connection saved');
          }}
        />
        {canManage && <Test connection={connection} />}
        {can('domains:read') && <Domains connection={connection} />}
      </div>
      <ConfirmDialog
        isOpen={open === 'activate'}
        onClose={close}
        isDestructive={false}
        title={`Activate ${name}?`}
        confirmLabel="Activate connection"
        onConfirm={async () => {
          onChanged(await api.ssoConnections.activate(id));
          toast('Connection activated');
        }}
      >
        People with an account at this provider can then sign in to your applications with it.
      </ConfirmDialog>
      <ConfirmDialog
        isOpen={open === 'disable'}
        onClose={close}
        title={`Disable ${name}?`}
        confirmLabel="Disable connection"
        onConfirm={async () => {
          onChanged(await api.ssoConnections.disable(id));
          toast('Connection disabled');
        }}
      >
        Nobody can sign in with it until you activate it again. Its settings stay.
      </ConfirmDialog>
      <ConfirmDialog
        isOpen={open === 'delete'}
        onClose={close}
        title={`Delete ${name}?`}
        confirmLabel="Delete connection"
        typeToConfirm={name}
        onConfirm={async () => {
          await api.ssoConnections.remove(id);
          toast('Connection deleted');
          router.push('/dashboard/security/sso');
        }}
      >
        Its settings are gone for good. A connection that end users have signed in with cannot be
        deleted, only disabled.
      </ConfirmDialog>
    </>
  );
}

/** What has to be entered at the identity provider. */
function ProviderSide({ connection: { id, oidc, saml } }) {
  const { api } = useOrganization();
  const { run, isPending, problem } = useAction(async () => {
    saveFile(await api.ssoConnections.getMetadata(id), 'identityhub-saml-metadata.xml');
  });
  return (
    <Panel
      title="Enter this at the provider"
      actions={
        saml && (
          <Button isPending={isPending} onClick={() => run()}>
            Download metadata
          </Button>
        )
      }
    >
      <Problem problem={problem} />
      <DetailList
        items={
          oidc
            ? [
                {
                  label: 'Redirect URI',
                  value: <CopyValue value={oidc.redirectUri} label="redirect URI" />,
                },
              ]
            : [
                {
                  label: 'Entity ID',
                  value: <CopyValue value={saml.entityId} label="entity ID" />,
                },
                {
                  label: 'Reply address (ACS)',
                  value: <CopyValue value={saml.acsUrl} label="reply address" />,
                },
              ]
        }
      />
    </Panel>
  );
}

function Test({ connection }) {
  const { api } = useOrganization();
  const [result, setResult] = useState(null);
  const { run, isPending, problem } = useAction(async () => {
    setResult(null);
    setResult({ ...(await api.ssoConnections.test(connection.id)), at: new Date().toISOString() });
  });
  return (
    <Panel
      title="Test"
      description="Asks the provider whether these settings can work. Signs nobody in, so sign in once yourself before you rely on it."
      actions={
        <Button isPending={isPending} onClick={() => run()}>
          {isPending ? 'Testing' : 'Test connection'}
        </Button>
      }
      isFlush={!result && !problem}
    >
      <Problem problem={problem} />
      <div role="status">
        {result && (
          <>
            <p className="text-sm font-medium">
              {result.isUsable ? 'These settings can work.' : 'These settings cannot work yet.'}{' '}
              <span className="text-ink-soft font-normal">
                Tested <Time value={result.at} />.
              </span>
            </p>
            <ul className="divide-line mt-3 divide-y text-sm">
              {result.checks.map(({ name, status, message }) => (
                <li key={name} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
                  <StatusBadge status={status} />
                  <span className="min-w-0 flex-1 basis-60">
                    <span className="font-medium">{describeAction(name)}.</span> {message}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Panel>
  );
}

function Domains({ connection }) {
  const { api } = useOrganization();
  const domains = useQuery('domains', (signal) => api.domains.list({ limit: 100 }, { signal }));
  return (
    <Panel
      title="Domains"
      description="People with an email address of these domains are sent to this provider."
      actions={<TextLink href="/dashboard/security/domains">Manage domains</TextLink>}
    >
      <Loaded query={domains} lines={2}>
        {({ data }) => {
          const linked = data.filter(({ ssoConnectionId }) => ssoConnectionId === connection.id);
          return linked.length > 0 ? (
            <ul className="space-y-2 text-sm">
              {linked.map(({ id, domain, status }) => (
                <li key={id} className="flex items-center gap-3">
                  {domain} <StatusBadge status={status} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-ink-soft text-sm">
              None. Without one, people reach this provider only when it is the default connection.
            </p>
          );
        }}
      </Loaded>
    </Panel>
  );
}
