'use client';

import { useRouter } from 'next/navigation';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { Loaded } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { useQuery } from '@/hooks/use-query';
import { PolicyForm } from './policy-form';

const TRAIL = [{ href: '/dashboard/security/policies', label: 'Policies' }];

export function NewPolicyPage() {
  const { api, can } = useOrganization();
  const router = useRouter();
  const toast = useToast();
  const options = useQuery('policy-options', async (signal) => {
    const [catalog, applications] = await Promise.all([
      api.policies.operations({ signal }),
      can('applications:read') ? api.applications.list({ limit: 100 }, { signal }) : { data: [] },
    ]);
    return { catalog, applications: applications.data };
  });
  return (
    <>
      <PageHeader
        title="Create a policy"
        trail={TRAIL}
        description="It starts as a draft and changes nothing until you activate it."
      />
      <Panel>
        <Loaded query={options} lines={8}>
          {(data) => (
            <PolicyForm
              {...data}
              policy={null}
              submitLabel="Create policy"
              onSubmit={async (body) => {
                const { id } = await api.policies.create(body);
                toast('Policy created as a draft');
                router.push(`/dashboard/security/policies/${id}`);
              }}
            />
          )}
        </Loaded>
      </Panel>
    </>
  );
}
