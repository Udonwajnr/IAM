import { PublicFrame } from '@/components/sign-in/public-frame';
import { SignInPage } from '@/components/sign-in/sign-in-page';

export const metadata = { title: 'Sign in', robots: { index: false, follow: false } };

export default async function Page({ searchParams }) {
  const { returnTo } = await searchParams;
  return (
    <PublicFrame>
      <SignInPage returnTo={returnTo} />
    </PublicFrame>
  );
}
