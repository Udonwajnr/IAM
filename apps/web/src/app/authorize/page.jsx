import { AuthorizeFlow } from '@/components/authorize/authorize-flow';
import { Guilloche } from '@/components/guilloche';

export const metadata = { title: 'Sign in', robots: { index: false, follow: false } };

/** Where the authorization endpoint of the API sends people. */
export default async function AuthorizePage({ searchParams }) {
  const { request } = await searchParams;
  return (
    <main className="relative min-h-dvh overflow-hidden px-6 pt-8 pb-16 sm:px-12 sm:pt-10 lg:px-20">
      <Guilloche className="absolute top-1/2 -right-[20vw] hidden w-[54vw] -translate-y-1/2 lg:block" />
      <p className="relative text-xl font-bold [font-stretch:118%]">IdentityHub</p>
      <div className="relative mt-12 max-w-md sm:mt-20">
        <AuthorizeFlow requestId={typeof request === 'string' ? request : ''} />
      </div>
    </main>
  );
}
