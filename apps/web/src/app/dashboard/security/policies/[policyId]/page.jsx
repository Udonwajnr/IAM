import { PolicyPage } from '@/components/security/policy-page';

export const metadata = { title: 'Policy' };

export default async function Page({ params }) {
  const { policyId } = await params;
  return <PolicyPage policyId={policyId} />;
}
