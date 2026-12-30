import { EndUserPage } from '@/components/end-users/end-user-page';

export const metadata = { title: 'End user' };

export default async function Page({ params }) {
  const { endUserId } = await params;
  return <EndUserPage endUserId={endUserId} />;
}
