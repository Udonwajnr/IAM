import { SsoConnectionPage } from '@/components/security/sso-connection-page';

export const metadata = { title: 'Connection' };

export default async function Page({ params }) {
  const { connectionId } = await params;
  return <SsoConnectionPage connectionId={connectionId} />;
}
