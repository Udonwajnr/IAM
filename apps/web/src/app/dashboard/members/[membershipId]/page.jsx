import { MemberPage } from '@/components/members/member-page';

export const metadata = { title: 'Member' };

export default async function Page({ params }) {
  const { membershipId } = await params;
  return <MemberPage membershipId={membershipId} />;
}
