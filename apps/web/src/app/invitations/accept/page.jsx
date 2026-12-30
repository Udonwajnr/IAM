import { InvitationPage } from '@/components/sign-in/invitation-page';
import { PublicFrame } from '@/components/sign-in/public-frame';

export const metadata = { title: 'Invitation', robots: { index: false, follow: false } };

export default function Page() {
  return (
    <PublicFrame>
      <InvitationPage />
    </PublicFrame>
  );
}
